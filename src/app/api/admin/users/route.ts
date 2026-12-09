import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { captureMonitoringError } from '@/lib/monitoring';
import { resolveDepartment } from '@/lib/departments';
import {
  buildDefaultNotificationPreferencesForRole,
  syncLegacyNotificationLevel,
} from '@/lib/notification-preferences';
import { validatePasswordStrength } from '@/lib/security';

const createUserSchema = z.object({
  email: z.string().trim().email('Correo electrónico inválido'),
  password: z
    .string()
    .superRefine((val, ctx) => {
      const check = validatePasswordStrength(val);
      if (!check.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: check.error || 'Contraseña poco segura.',
        });
      }
    }),
  full_name: z.string().trim().min(2, 'Nombre demasiado corto').max(120),
  phone: z.string().trim().max(30).optional(),
  role: z.enum(['admin', 'coordinator', 'technician']).default('technician'),
  department: z.enum(['tech', 'project']).nullable().optional(),
});

/**
 * POST /api/admin/users
 * Administrador: puede crear cualquier rol y departamento (Global si admin).
 * Coordinador Tech / Project: solo puede crear Coordinadores o Técnicos de su propio departamento.
 */
export async function POST(request: Request) {
  try {
    const rl = await checkRateLimit(`admin-users-post:${getClientIp(request)}`, 10, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl);
    }

    const supabaseServer = await getSupabaseServerClient();
    const supabaseAdmin = getSupabaseAdminClient();

    if (!supabaseServer || !supabaseAdmin) {
      return NextResponse.json(
        { error: 'Supabase Admin no configurado en el servidor' },
        { status: 503 }
      );
    }

    const {
      data: { user },
    } = await supabaseServer.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    const { data: callerProfile } = await supabaseAdmin
      .from('profiles')
      .select('role, department, is_active')
      .eq('id', user.id)
      .single();

    const isCallerAdmin = callerProfile?.is_active && callerProfile.role === 'admin';
    const isCallerCoord = callerProfile?.is_active && callerProfile.role === 'coordinator';

    if (!isCallerAdmin && !isCallerCoord) {
      return NextResponse.json(
        { error: 'Solo un Administrador o Coordinador activo puede crear usuarios.' },
        { status: 403 }
      );
    }

    const rawBody = await request.json();
    const parsed = createUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos inválidos' },
        { status: 400 }
      );
    }

    const { email, password, full_name, phone, role, department } = parsed.data;

    if (isCallerCoord) {
      if (role === 'admin') {
        return NextResponse.json(
          { error: 'Un Coordinador no puede crear cuentas de Administrador.' },
          { status: 403 }
        );
      }
      const callerDept = resolveDepartment(callerProfile.department);
      if (department && department !== callerDept) {
        return NextResponse.json(
          { error: 'Solo puedes crear usuarios dentro de tu propio departamento.' },
          { status: 403 }
        );
      }
    }

    const effectiveDepartment =
      role === 'admin'
        ? null
        : isCallerCoord
        ? resolveDepartment(callerProfile.department)
        : resolveDepartment(department);

    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name,
        phone: phone || null,
        role,
        department: effectiveDepartment,
      },
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const defaultNotifPrefs = buildDefaultNotificationPreferencesForRole(
      role,
      effectiveDepartment
    );
    const defaultNotifLevel = syncLegacyNotificationLevel(defaultNotifPrefs);

    const { error: profErr } = await supabaseAdmin
      .from('profiles')
      .update({
        full_name,
        phone: phone || null,
        role,
        department: effectiveDepartment,
        notification_level: defaultNotifLevel,
        notification_preferences: defaultNotifPrefs,
      })
      .eq('id', created.user.id);

    if (profErr?.code === '42703') {
      await supabaseAdmin
        .from('profiles')
        .update({
          full_name,
          phone: phone || null,
          role,
          notification_level: defaultNotifLevel,
        })
        .eq('id', created.user.id);
    }

    return NextResponse.json({ ok: true, userId: created.user.id });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/admin/users' });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error creando usuario' },
      { status: 500 }
    );
  }
}
