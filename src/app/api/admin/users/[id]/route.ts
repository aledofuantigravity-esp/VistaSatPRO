import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { captureMonitoringError } from '@/lib/monitoring';
import {
  buildDefaultNotificationPreferencesForRole,
  normalizeNotificationPreferences,
  syncLegacyNotificationLevel,
} from '@/lib/notification-preferences';
import { canDeleteTargetUser, canManageTargetUser, resolveDepartment } from '@/lib/departments';
import { validatePasswordStrength } from '@/lib/security';
import { logSecurityEvent } from '@/lib/security-audit-server';
import type { Department, NotificationLevel, UserRole } from '@/types/database';

const channelToggleSchema = z.object({
  in_app: z.boolean(),
  push: z.boolean(),
});

const notificationPreferencesSchema = z.object({
  scope: z.enum(['all', 'assigned_or_created', 'assigned_only', 'none']),
  include_unassigned_new_tasks: z.boolean(),
  include_created_by_me: z.boolean(),
  in_app_enabled: z.boolean(),
  push_enabled: z.boolean(),
  events: z.object({
    task_created: channelToggleSchema,
    task_assigned: channelToggleSchema,
    comment_added: channelToggleSchema,
    status_changed: channelToggleSchema,
    priority_changed: channelToggleSchema,
    task_updated: channelToggleSchema,
    sla_alert: channelToggleSchema,
  }),
  task_types: z.object({
    installation: z.boolean(),
    rma_incident: z.boolean(),
    cxc_incident: z.boolean(),
    project_incident: z.boolean().optional(),
    task: z.boolean(),
  }),
  min_priority_in_app: z.enum(['low', 'medium', 'high', 'urgent']),
  min_priority_push: z.enum(['low', 'medium', 'high', 'urgent']),
  morning_digest: channelToggleSchema.optional(),
  quiet_hours: z.object({
    enabled: z.boolean(),
    start: z.string().regex(/^\d{2}:\d{2}$/),
    end: z.string().regex(/^\d{2}:\d{2}$/),
    allow_urgent_override: z.boolean(),
  }),
  allow_user_override: z.boolean(),
});

const targetIdSchema = z.string().uuid('ID de usuario inválido');

const updateUserSchema = z.object({
  full_name: z.string().trim().min(2, 'Nombre demasiado corto').max(120).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  role: z.enum(['admin', 'coordinator', 'technician']).optional(),
  department: z.enum(['tech', 'project']).nullable().optional(),
  is_active: z.boolean().optional(),
  password: z
    .string()
    .superRefine((val, ctx) => {
      const check = validatePasswordStrength(val);
      if (!check.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: check.error || 'La contraseña no cumple los requisitos mínimos.',
        });
      }
    })
    .optional(),
  notification_level: z.enum(['all', 'assigned_or_created', 'none']).optional(),
  notification_preferences: notificationPreferencesSchema.optional(),
});

/**
 * PATCH /api/admin/users/[id]
 * Exclusivo para el Administrador activo.
 * Al desactivar un usuario, revoca/banea su acceso en Supabase Auth y desactiva sus push_subscriptions.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: targetId } = await params;
    const idCheck = targetIdSchema.safeParse(targetId);
    if (!idCheck.success) {
      return NextResponse.json({ error: 'Identificador de usuario inválido' }, { status: 400 });
    }

    const auth = await requireAuthenticatedApiProfile(request, {
      allowedRoles: ['admin', 'coordinator'],
    });
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(`admin-users-patch:${auth.user.id}:${auth.ip}`, 15, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl);
    }

    const { user, profile: callerProfile, supabaseAdmin } = auth;
    const isCallerCoord = callerProfile.role === 'coordinator';

    const { data: targetCurrent } = await supabaseAdmin
      .from('profiles')
      .select('full_name, email, role, department, is_active, notification_level')
      .eq('id', targetId)
      .single();

    if (!targetCurrent) {
      return NextResponse.json({ error: 'Usuario objetivo no encontrado.' }, { status: 404 });
    }

    if (
      !canManageTargetUser(
        {
          role: callerProfile.role as UserRole,
          department: (callerProfile.department as Department | null) ?? null,
        },
        {
          role: targetCurrent.role as UserRole,
          department: (targetCurrent.department as Department | null) ?? null,
        }
      )
    ) {
      return NextResponse.json(
        {
          error:
            'Un Coordinador solo puede modificar usuarios no-administradores de su propio departamento.',
        },
        { status: 403 }
      );
    }

    const rawBody = await request.json();
    const parsed = updateUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de actualización inválidos' },
        { status: 400 }
      );
    }

    const patch = parsed.data;
    const nowIso = new Date().toISOString();
    let passwordUpdated = false;
    let sessionRevoked = false;

    if (isCallerCoord) {
      if (patch.role === 'admin') {
        return NextResponse.json(
          { error: 'Un Coordinador no puede asignar el rol Administrador.' },
          { status: 403 }
        );
      }
      const callerDept = resolveDepartment(callerProfile.department);
      if (patch.department !== undefined && patch.department !== callerDept) {
        return NextResponse.json(
          { error: 'Un Coordinador no puede cambiar el departamento de un usuario.' },
          { status: 403 }
        );
      }
    }

    // Impedir que el usuario activo se desactive o degrade su propio rol accidentalmente
    if (
      targetId === user.id &&
      (patch.is_active === false ||
        (patch.role && patch.role !== callerProfile.role))
    ) {
      return NextResponse.json(
        { error: 'No puedes desactivar ni rebajar el rol de tu propia cuenta.' },
        { status: 400 }
      );
    }

    if (patch.password !== undefined) {
      const { error: passErr } = await supabaseAdmin.auth.admin.updateUserById(targetId, {
        password: patch.password,
      });
      if (passErr) {
        return NextResponse.json(
          { error: passErr.message || 'No se pudo actualizar la contraseña en Auth.' },
          { status: 400 }
        );
      }
      passwordUpdated = true;
      sessionRevoked = true;

      // Revocar también tokens de refresco y sesiones activas si la función RPC 0023 está aplicada
      try {
        await supabaseAdmin.rpc('revoke_user_auth_sessions', { p_user_id: targetId });
      } catch {
        // Fallback silencioso: session_revoked_at en profiles sigue forzando el cierre
      }
    }

    if (patch.is_active !== undefined) {
      const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(targetId, {
        ban_duration: patch.is_active ? 'none' : '876000h',
      });
      if (banErr) {
        return NextResponse.json(
          { error: banErr.message || 'No se pudo actualizar el estado en Auth.' },
          { status: 400 }
        );
      }

      if (!patch.is_active) {
        await supabaseAdmin
          .from('push_subscriptions')
          .update({ is_active: false })
          .eq('user_id', targetId);
        try {
          await supabaseAdmin.rpc('revoke_user_auth_sessions', { p_user_id: targetId });
        } catch {
          // Best effort
        }
      }
    }

    const effectiveRole = (patch.role || targetCurrent.role || 'technician') as UserRole;
    const effectiveDepartment: Department | null =
      effectiveRole === 'admin'
        ? null
        : isCallerCoord
        ? resolveDepartment(callerProfile.department)
        : resolveDepartment(patch.department ?? targetCurrent.department);
    const effectiveLegacyLevel = (patch.notification_level ||
      targetCurrent?.notification_level ||
      'assigned_or_created') as NotificationLevel;

    const dbPayload: Record<string, unknown> = {
      ...(patch.full_name !== undefined ? { full_name: patch.full_name } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.role !== undefined || patch.department !== undefined
        ? { department: effectiveDepartment }
        : {}),
      ...(patch.is_active !== undefined ? { is_active: patch.is_active } : {}),
      ...(patch.is_active === false || passwordUpdated ? { is_online: false } : {}),
      ...(passwordUpdated ? { session_revoked_at: nowIso } : {}),
      updated_at: nowIso,
    };

    if (patch.notification_preferences !== undefined) {
      const normalized = normalizeNotificationPreferences(
        {
          ...patch.notification_preferences,
          task_types: {
            ...patch.notification_preferences.task_types,
            project_incident:
              patch.notification_preferences.task_types.project_incident ??
              (effectiveRole === 'admin' || effectiveDepartment === 'project'),
          },
        },
        effectiveRole,
        effectiveLegacyLevel
      );
      if (effectiveRole !== 'admin' && effectiveDepartment === 'project') {
        normalized.task_types.rma_incident = false;
        normalized.task_types.cxc_incident = false;
      } else if (effectiveRole !== 'admin' && effectiveDepartment === 'tech') {
        normalized.task_types.project_incident = false;
      }
      normalized.allow_user_override =
        effectiveRole === 'admin' || effectiveRole === 'coordinator';
      dbPayload.notification_preferences = normalized;
      dbPayload.notification_level = syncLegacyNotificationLevel(normalized);
    } else if (patch.notification_level !== undefined) {
      dbPayload.notification_level = patch.notification_level;
    } else if (
      targetCurrent.role === 'technician' &&
      (effectiveRole === 'coordinator' || effectiveRole === 'admin')
    ) {
      const promotedPrefs = buildDefaultNotificationPreferencesForRole(
        effectiveRole,
        effectiveDepartment
      );
      dbPayload.notification_preferences = promotedPrefs;
      dbPayload.notification_level = syncLegacyNotificationLevel(promotedPrefs);
    }

    let { data: updated, error } = await supabaseAdmin
      .from('profiles')
      .update(dbPayload)
      .eq('id', targetId)
      .select()
      .single();

    // Fallback retroactivo si faltan columnas de migraciones opcionales (0008 / 0023 / 0024)
    if (error?.code === '42703') {
      const fallbackPayload = { ...dbPayload };
      delete fallbackPayload.notification_preferences;
      delete fallbackPayload.session_revoked_at;
      delete fallbackPayload.department;
      const retry = await supabaseAdmin
        .from('profiles')
        .update(fallbackPayload)
        .eq('id', targetId)
        .select()
        .single();
      updated = retry.data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const targetLabel =
      (updated as { full_name?: string } | null)?.full_name ||
      targetCurrent.full_name ||
      targetCurrent.email ||
      targetId;

    if (passwordUpdated) {
      await logSecurityEvent(supabaseAdmin, {
        eventType: 'user_password_changed',
        actor: callerProfile,
        targetType: 'user',
        targetId,
        summary: `Contraseña actualizada y sesiones revocadas para ${targetLabel}`,
        ipAddress: auth.ip,
        userAgent: auth.userAgent,
      });
    }

    if (patch.is_active !== undefined && patch.is_active !== targetCurrent.is_active) {
      await logSecurityEvent(supabaseAdmin, {
        eventType: patch.is_active ? 'user_reactivated' : 'user_deactivated',
        actor: callerProfile,
        targetType: 'user',
        targetId,
        summary: patch.is_active
          ? `Cuenta reactivada: ${targetLabel}`
          : `Cuenta desactivada y acceso bloqueado: ${targetLabel}`,
        ipAddress: auth.ip,
        userAgent: auth.userAgent,
      });
    }

    if (
      (patch.role !== undefined && patch.role !== targetCurrent.role) ||
      (patch.department !== undefined && effectiveDepartment !== targetCurrent.department)
    ) {
      await logSecurityEvent(supabaseAdmin, {
        eventType: 'user_role_changed',
        actor: callerProfile,
        targetType: 'user',
        targetId,
        summary: `Permisos actualizados en ${targetLabel}: ${targetCurrent.role} → ${effectiveRole}${effectiveDepartment ? ` (${effectiveDepartment})` : ''}`,
        metadata: {
          previousRole: targetCurrent.role,
          newRole: effectiveRole,
          previousDepartment: targetCurrent.department,
          newDepartment: effectiveDepartment,
        },
        ipAddress: auth.ip,
        userAgent: auth.userAgent,
      });
    }

    return NextResponse.json({
      ok: true,
      profile: updated,
      passwordUpdated,
      sessionRevoked,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/admin/users/[id]' });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error actualizando usuario' },
      { status: 500 }
    );
  }
}

const deleteUserSchema = z
  .object({
    reassignTo: z.string().uuid('Técnico de reasignación inválido').nullable().optional(),
    reason: z.string().trim().max(300).nullable().optional(),
  })
  .optional();

/**
 * DELETE /api/admin/users/[id]
 * Exclusivo para el Administrador activo.
 * Envía el usuario a la Papelera General durante 30 días naturales:
 * - Reasigna opcionalmente los partes abiertos a otro técnico activo del mismo departamento.
 * - Banea el acceso en Supabase Auth, revoca sesiones activas y desactiva push_subscriptions.
 * - Marca `deleted_at`, `deleted_by`, `deletion_reason` e `is_active = false` en `profiles`.
 * (Tras 30 días, la purga automática ejecuta `prepare_delete_user` + borrado definitivo en Auth).
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: targetId } = await params;
    const idCheck = targetIdSchema.safeParse(targetId);
    if (!idCheck.success) {
      return NextResponse.json({ error: 'Identificador de usuario inválido' }, { status: 400 });
    }

    const auth = await requireAuthenticatedApiProfile(request, {
      allowedRoles: ['admin'],
    });
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(`admin-users-delete:${auth.user.id}:${auth.ip}`, 10, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl);
    }

    const { user, profile: callerProfile, supabaseAdmin } = auth;

    if (targetId === user.id) {
      return NextResponse.json(
        { error: 'No puedes eliminar tu propia cuenta de Administrador.' },
        { status: 400 }
      );
    }

    const { data: targetCurrent } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, email, role, department, is_active')
      .eq('id', targetId)
      .single();

    if (!targetCurrent) {
      return NextResponse.json({ error: 'Usuario objetivo no encontrado.' }, { status: 404 });
    }

    const { count: otherActiveAdmins } = await supabaseAdmin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('is_active', true)
      .neq('id', targetId);

    if (
      !canDeleteTargetUser(
        { id: user.id, role: 'admin' },
        { id: targetCurrent.id, role: targetCurrent.role as UserRole },
        otherActiveAdmins ?? 0
      )
    ) {
      return NextResponse.json(
        { error: 'No puedes eliminar al último Administrador activo del sistema.' },
        { status: 400 }
      );
    }

    let rawBody: unknown = {};
    try {
      const text = await request.text();
      if (text.trim()) rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
    }

    const parsedBody = deleteUserSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: parsedBody.error.issues[0]?.message || 'Parámetros de eliminación inválidos.' },
        { status: 400 }
      );
    }

    const reassignTo = parsedBody.data?.reassignTo ?? null;
    const deletionReason = parsedBody.data?.reason?.trim() || null;
    let reassignedTasks = 0;

    if (reassignTo) {
      if (reassignTo === targetId) {
        return NextResponse.json(
          { error: 'No puedes reasignar los partes al mismo usuario que estás eliminando.' },
          { status: 400 }
        );
      }

      const { data: reassignProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role, department, is_active')
        .eq('id', reassignTo)
        .single();

      if (
        !reassignProfile ||
        !reassignProfile.is_active ||
        reassignProfile.role !== 'technician'
      ) {
        return NextResponse.json(
          { error: 'El técnico seleccionado para reasignar partes debe estar activo.' },
          { status: 400 }
        );
      }

      if (
        targetCurrent.role !== 'admin' &&
        resolveDepartment(reassignProfile.department) !==
          resolveDepartment(targetCurrent.department)
      ) {
        return NextResponse.json(
          { error: 'El técnico de reasignación debe pertenecer al mismo departamento.' },
          { status: 400 }
        );
      }

      const { data: reassignedRows, error: reassignErr } = await supabaseAdmin
        .from('tasks')
        .update({
          assigned_to: reassignTo,
          updated_at: new Date().toISOString(),
        })
        .eq('assigned_to', targetId)
        .is('deleted_at', null)
        .not('status', 'in', '("completed","cancelled")')
        .select('id');

      if (reassignErr) {
        return NextResponse.json(
          { error: reassignErr.message || 'No se pudieron reasignar los partes abiertos.' },
          { status: 400 }
        );
      }
      reassignedTasks = reassignedRows?.length ?? 0;
    }

    const nowIso = new Date().toISOString();

    const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(targetId, {
      ban_duration: '876000h',
    });
    if (banErr) {
      return NextResponse.json(
        { error: banErr.message || 'No se pudo bloquear la cuenta en Supabase Auth.' },
        { status: 400 }
      );
    }

    await supabaseAdmin
      .from('push_subscriptions')
      .update({ is_active: false })
      .eq('user_id', targetId);

    try {
      await supabaseAdmin.rpc('revoke_user_auth_sessions', { p_user_id: targetId });
    } catch {
      // Best effort
    }

    const { error: softDelErr } = await supabaseAdmin
      .from('profiles')
      .update({
        is_active: false,
        deleted_at: nowIso,
        deleted_by: user.id,
        deletion_reason: deletionReason,
        session_revoked_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', targetId);

    if (softDelErr) {
      return NextResponse.json(
        {
          error:
            softDelErr.code === '42703'
              ? 'Falta ejecutar la migración SQL 0039 para enviar usuarios a la papelera.'
              : softDelErr.message || 'No se pudo enviar el usuario a la papelera.',
        },
        { status: softDelErr.code === '42703' ? 503 : 400 }
      );
    }

    await logSecurityEvent(supabaseAdmin, {
      eventType: 'user_deleted',
      actor: callerProfile,
      targetType: 'user',
      targetId,
      summary: `Usuario enviado a papelera: ${targetCurrent.full_name || targetCurrent.email || targetId}`,
      metadata: {
        role: targetCurrent.role,
        department: targetCurrent.department,
        reassignedTasks,
        reason: deletionReason,
      },
      ipAddress: auth.ip,
      userAgent: auth.userAgent,
    });

    return NextResponse.json({
      ok: true,
      deletedUserId: targetId,
      reassignedTasks,
      softDeleted: true,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/admin/users/[id]:DELETE' });
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Error eliminando el usuario.',
      },
      { status: 500 }
    );
  }
}
