import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import {
  computeTrackingExpiresAt,
  DEFAULT_TRACKING_EXPIRY_DAYS,
  isTrackableTaskType,
} from '@/lib/client-tracking';
import { resolveDepartment } from '@/lib/departments';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security-audit-server';

const trackingActionSchema = z.object({
  action: z.enum(['generate', 'regenerate', 'disable', 'enable', 'update_expiry']),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

const uuidSchema = z.string().uuid();

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

function isMissingTrackingColumnsError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('tracking_token') ||
    msg.includes('tracking_enabled') ||
    err.code === '42703' ||
    err.code === 'PGRST204'
  );
}

function isMissingExtendedTrackingColumnsError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('tracking_expires_at') ||
    msg.includes('tracking_views_count') ||
    msg.includes('tracking_last_viewed_at') ||
    err.code === '42703' ||
    err.code === 'PGRST204'
  );
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Identificador de parte no válido.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const auth = await requireAuthenticatedApiProfile(request, {
    headers: NO_STORE_HEADERS,
  });
  if (!auth.ok) return auth.response;

  const rl = await checkRateLimit(`task-tracking:${auth.user.id}:${auth.ip}`, 20, 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl);
  }

  const { user, profile: callerProfile, supabaseAdmin } = auth;

  let bodyRaw: unknown;
  try {
    bodyRaw = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Cuerpo JSON inválido.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = trackingActionSchema.safeParse(bodyRaw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Acción de seguimiento no válida.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  type TaskTrackingRow = {
    id: string;
    code?: string | null;
    task_type: string;
    department: string | null;
    assigned_to: string | null;
    created_by: string | null;
    deleted_at: string | null;
    tracking_token: string | null;
    tracking_enabled: boolean | null;
    tracking_created_at: string | null;
    tracking_expires_at?: string | null;
    tracking_views_count?: number | null;
    tracking_last_viewed_at?: string | null;
  };

  let hasExtendedCols = true;
  let { data: taskRowData, error: taskErr } = await supabaseAdmin
    .from('tasks')
    .select(
      'id, code, task_type, department, assigned_to, created_by, deleted_at, tracking_token, tracking_enabled, tracking_created_at, tracking_expires_at, tracking_views_count, tracking_last_viewed_at'
    )
    .eq('id', id)
    .maybeSingle();

  if (taskErr && isMissingExtendedTrackingColumnsError(taskErr)) {
    hasExtendedCols = false;
    const retry = await supabaseAdmin
      .from('tasks')
      .select(
        'id, code, task_type, department, assigned_to, created_by, deleted_at, tracking_token, tracking_enabled, tracking_created_at'
      )
      .eq('id', id)
      .maybeSingle();
    taskRowData = retry.data as typeof taskRowData;
    taskErr = retry.error;
  }

  if (taskErr) {
    if (isMissingTrackingColumnsError(taskErr)) {
      return NextResponse.json(
        {
          error:
            'Falta aplicar la migración SQL 0037_client_tracking_links.sql en Supabase antes de generar enlaces de cliente.',
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
    captureMonitoringError(taskErr, { scope: 'taskTrackingSelect', taskId: id });
    return NextResponse.json(
      { error: 'No se pudo consultar el parte.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const taskRow = taskRowData as TaskTrackingRow | null;
  if (!taskRow) {
    return NextResponse.json(
      { error: 'Parte no encontrado.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const taskDept = resolveDepartment(taskRow.department);
  const callerDept = resolveDepartment(callerProfile.department);
  const isAuthorized =
    callerProfile.role === 'admin' ||
    (callerProfile.role === 'coordinator' && taskDept === callerDept) ||
    (callerProfile.role === 'technician' &&
      taskDept === callerDept &&
      (taskRow.assigned_to === user.id || taskRow.created_by === user.id));

  if (!isAuthorized) {
    return NextResponse.json(
      { error: 'No tienes permisos para gestionar el enlace de este parte.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (taskRow.deleted_at) {
    return NextResponse.json(
      { error: 'No se puede generar enlace de seguimiento para un parte en la papelera.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!isTrackableTaskType(taskRow.task_type)) {
    return NextResponse.json(
      {
        error:
          'Los enlaces para clientes solo están disponibles en partes de Instalación, RMA o CXC.',
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { action, expiresInDays } = parsed.data;
  const now = new Date();
  const nowIso = now.toISOString();
  const nextToken = () => randomBytes(24).toString('hex');
  const requestedDays =
    expiresInDays === undefined ? DEFAULT_TRACKING_EXPIRY_DAYS : expiresInDays;
  const computedExpiry = computeTrackingExpiresAt(requestedDays, now);

  const patch: {
    tracking_token?: string;
    tracking_enabled?: boolean;
    tracking_created_at?: string;
    tracking_created_by?: string;
    tracking_expires_at?: string | null;
    tracking_views_count?: number;
    tracking_last_viewed_at?: string | null;
  } = {};

  if (action === 'disable') {
    patch.tracking_enabled = false;
  } else if (action === 'update_expiry') {
    if (!taskRow.tracking_token) {
      return NextResponse.json(
        { error: 'Primero genera un enlace de seguimiento.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (hasExtendedCols) {
      patch.tracking_expires_at = computeTrackingExpiresAt(expiresInDays ?? null, now);
    }
  } else if (action === 'regenerate') {
    patch.tracking_token = nextToken();
    patch.tracking_enabled = true;
    patch.tracking_created_at = nowIso;
    patch.tracking_created_by = user.id;
    if (hasExtendedCols) {
      patch.tracking_expires_at = computedExpiry;
      patch.tracking_views_count = 0;
      patch.tracking_last_viewed_at = null;
    }
  } else {
    // 'generate' o 'enable'
    if (taskRow.tracking_token) {
      patch.tracking_enabled = true;
      if (hasExtendedCols && expiresInDays !== undefined) {
        patch.tracking_expires_at = computedExpiry;
      } else if (hasExtendedCols && !taskRow.tracking_expires_at) {
        patch.tracking_expires_at = computeTrackingExpiresAt(DEFAULT_TRACKING_EXPIRY_DAYS, now);
      }
    } else {
      patch.tracking_token = nextToken();
      patch.tracking_enabled = true;
      patch.tracking_created_at = nowIso;
      patch.tracking_created_by = user.id;
      if (hasExtendedCols) {
        patch.tracking_expires_at = computedExpiry;
        patch.tracking_views_count = 0;
        patch.tracking_last_viewed_at = null;
      }
    }
  }

  const selectCols = hasExtendedCols
    ? 'tracking_token, tracking_enabled, tracking_created_at, tracking_created_by, tracking_expires_at, tracking_views_count, tracking_last_viewed_at'
    : 'tracking_token, tracking_enabled, tracking_created_at, tracking_created_by';

  const { data: updatedData, error: updateErr } = await supabaseAdmin
    .from('tasks')
    .update(patch)
    .eq('id', id)
    .select(selectCols)
    .single();

  if (updateErr || !updatedData) {
    if (isMissingTrackingColumnsError(updateErr)) {
      return NextResponse.json(
        {
          error:
            'Falta aplicar la migración SQL 0037_client_tracking_links.sql en Supabase.',
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
    captureMonitoringError(updateErr, { scope: 'taskTrackingUpdate', taskId: id, action });
    return NextResponse.json(
      { error: 'No se pudo actualizar el enlace de seguimiento.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const updated = updatedData as unknown as {
    tracking_token: string | null;
    tracking_enabled: boolean;
    tracking_created_at: string | null;
    tracking_created_by: string | null;
    tracking_expires_at?: string | null;
    tracking_views_count?: number | null;
    tracking_last_viewed_at?: string | null;
  };

  try {
    const auditEntry =
      action === 'disable'
        ? {
            old_value: 'enabled',
            new_value: 'disabled',
            note: 'Enlace público de seguimiento desactivado',
            secEvent: 'tracking_link_disabled' as const,
          }
        : action === 'update_expiry'
        ? {
            old_value: taskRow.tracking_expires_at ?? 'none',
            new_value: updated.tracking_expires_at ?? 'none',
            note: updated.tracking_expires_at
              ? `Caducidad de enlace fijada hasta ${new Date(updated.tracking_expires_at).toLocaleDateString('es-ES')}`
              : 'Caducidad de enlace configurada sin fecha límite',
            secEvent: 'tracking_expiry_updated' as const,
          }
        : action === 'regenerate'
        ? {
            old_value: 'previous_token',
            new_value: 'regenerated',
            note: 'Enlace público de seguimiento regenerado (el enlace anterior quedó invalidado)',
            secEvent: 'tracking_link_regenerated' as const,
          }
        : taskRow.tracking_token
        ? {
            old_value: 'disabled',
            new_value: 'enabled',
            note: 'Enlace público de seguimiento reactivado para el cliente',
            secEvent: 'tracking_link_enabled' as const,
          }
        : {
            old_value: null,
            new_value: 'enabled',
            note: 'Enlace público de seguimiento generado para el cliente',
            secEvent: 'tracking_link_generated' as const,
          };

    await Promise.all([
      supabaseAdmin.from('task_history').insert({
        task_id: id,
        actor_id: user.id,
        event_type: 'field_updated',
        field_name: 'client_tracking',
        old_value: auditEntry.old_value,
        new_value: auditEntry.new_value,
        note: auditEntry.note,
      }),
      logSecurityEvent(supabaseAdmin, {
        eventType: auditEntry.secEvent,
        actor: callerProfile,
        targetType: 'task',
        targetId: id,
        summary: `${taskRow.code || id}: ${auditEntry.note}`,
        metadata: { action, expiresAt: updated.tracking_expires_at ?? null },
        ipAddress: auth.ip,
        userAgent: auth.userAgent,
      }),
    ]);
  } catch (auditErr) {
    captureMonitoringError(auditErr, { scope: 'taskTrackingAudit', taskId: id, action });
  }

  return NextResponse.json(
    {
      tracking_token: updated.tracking_token ?? null,
      tracking_enabled: Boolean(updated.tracking_enabled),
      tracking_created_at: updated.tracking_created_at ?? null,
      tracking_created_by: updated.tracking_created_by ?? null,
      tracking_expires_at: updated.tracking_expires_at ?? null,
      tracking_views_count: Number(updated.tracking_views_count ?? 0),
      tracking_last_viewed_at: updated.tracking_last_viewed_at ?? null,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
