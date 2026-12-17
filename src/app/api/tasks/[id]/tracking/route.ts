import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isTrackableTaskType } from '@/lib/client-tracking';
import { resolveDepartment } from '@/lib/departments';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';

const trackingActionSchema = z.object({
  action: z.enum(['generate', 'regenerate', 'disable', 'enable']),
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

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rl = await checkRateLimit(`task-tracking:${getClientIp(request)}`, 20, 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl);
  }

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: 'Identificador de parte no válido.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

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

  const supabaseServer = await getSupabaseServerClient();
  const supabaseAdmin = getSupabaseAdminClient();
  if (!supabaseServer || !supabaseAdmin) {
    return NextResponse.json(
      { error: 'Servicio de seguimiento no configurado en el servidor.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const {
    data: { user },
  } = await supabaseServer.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: 'No autenticado.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { data: callerProfile, error: profileErr } = await supabaseAdmin
    .from('profiles')
    .select('id, role, department, is_active')
    .eq('id', user.id)
    .single();

  if (profileErr || !callerProfile || !callerProfile.is_active) {
    return NextResponse.json(
      { error: 'Cuenta desactivada o sin perfil.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { data: taskRow, error: taskErr } = await supabaseAdmin
    .from('tasks')
    .select(
      'id, task_type, department, assigned_to, created_by, deleted_at, tracking_token, tracking_enabled, tracking_created_at'
    )
    .eq('id', id)
    .maybeSingle();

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

  const { action } = parsed.data;
  const nowIso = new Date().toISOString();
  const nextToken = () => randomBytes(24).toString('hex');

  let patch: {
    tracking_token?: string;
    tracking_enabled: boolean;
    tracking_created_at?: string;
    tracking_created_by?: string;
  };

  if (action === 'disable') {
    patch = { tracking_enabled: false };
  } else if (action === 'regenerate') {
    patch = {
      tracking_token: nextToken(),
      tracking_enabled: true,
      tracking_created_at: nowIso,
      tracking_created_by: user.id,
    };
  } else {
    // 'generate' o 'enable': reutiliza el token existente si ya tenía uno, o crea uno nuevo
    if (taskRow.tracking_token) {
      patch = { tracking_enabled: true };
    } else {
      patch = {
        tracking_token: nextToken(),
        tracking_enabled: true,
        tracking_created_at: nowIso,
        tracking_created_by: user.id,
      };
    }
  }

  const { data: updated, error: updateErr } = await supabaseAdmin
    .from('tasks')
    .update(patch)
    .eq('id', id)
    .select('tracking_token, tracking_enabled, tracking_created_at, tracking_created_by')
    .single();

  if (updateErr || !updated) {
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

  try {
    const auditEntry =
      action === 'disable'
        ? {
            old_value: 'enabled',
            new_value: 'disabled',
            note: 'Enlace público de seguimiento desactivado',
          }
        : action === 'regenerate'
        ? {
            old_value: 'previous_token',
            new_value: 'regenerated',
            note: 'Enlace público de seguimiento regenerado (el enlace anterior quedó invalidado)',
          }
        : taskRow.tracking_token
        ? {
            old_value: 'disabled',
            new_value: 'enabled',
            note: 'Enlace público de seguimiento reactivado para el cliente',
          }
        : {
            old_value: null,
            new_value: 'enabled',
            note: 'Enlace público de seguimiento generado para el cliente',
          };

    await supabaseAdmin.from('task_history').insert({
      task_id: id,
      actor_id: user.id,
      event_type: 'field_updated',
      field_name: 'client_tracking',
      old_value: auditEntry.old_value,
      new_value: auditEntry.new_value,
      note: auditEntry.note,
    });
  } catch (auditErr) {
    captureMonitoringError(auditErr, { scope: 'taskTrackingAudit', taskId: id, action });
  }

  return NextResponse.json(
    {
      tracking_token: updated.tracking_token ?? null,
      tracking_enabled: Boolean(updated.tracking_enabled),
      tracking_created_at: updated.tracking_created_at ?? null,
      tracking_created_by: updated.tracking_created_by ?? null,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
