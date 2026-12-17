import { NextResponse } from 'next/server';
import {
  isTrackingExpired,
  isValidTrackingToken,
  projectTaskToPublicTracking,
  TRACKABLE_TASK_TYPES,
  type RawTaskForPublicTracking,
} from '@/lib/client-tracking';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';

const PUBLIC_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
};

const BASE_PUBLIC_TRACKING_COLUMNS = [
  'id',
  'code',
  'department',
  'task_type',
  'status',
  'problem_desc',
  'equipment_ref',
  'equipment_sn',
  'installation_products',
  'scheduled_date',
  'scheduled_dates',
  'suggested_dates',
  'scheduled_time',
  'created_at',
  'updated_at',
  'completed_at',
  'resolution',
  'resolution_notes',
  'client_signature_url',
  'signer_name',
  'site_city',
  'tracking_enabled',
  'tracking_token',
  'deleted_at',
  'customer:customers(name, city)',
  'assignee:profiles!tasks_assigned_to_fkey(full_name, phone, email)',
];

const EXTENDED_PUBLIC_TRACKING_COLUMNS = [
  ...BASE_PUBLIC_TRACKING_COLUMNS,
  'tracking_expires_at',
  'tracking_views_count',
].join(', ');

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const rl = await checkRateLimit(`public-tracking:${getClientIp(request)}`, 30, 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl);
  }

  const { token } = await context.params;
  if (!isValidTrackingToken(token)) {
    return NextResponse.json(
      { error: 'Enlace de seguimiento no disponible o caducado.' },
      { status: 404, headers: PUBLIC_HEADERS }
    );
  }

  const supabaseAdmin = getSupabaseAdminClient();
  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: 'Servicio temporalmente no disponible.' },
      { status: 503, headers: PUBLIC_HEADERS }
    );
  }

  let hasExtendedColumns = true;
  let { data, error } = await supabaseAdmin
    .from('tasks')
    .select(EXTENDED_PUBLIC_TRACKING_COLUMNS)
    .eq('tracking_token', token.trim())
    .eq('tracking_enabled', true)
    .is('deleted_at', null)
    .in('task_type', [...TRACKABLE_TASK_TYPES])
    .maybeSingle();

  if (error?.code === '42703' || error?.code === 'PGRST204') {
    hasExtendedColumns = false;
    const retry = await supabaseAdmin
      .from('tasks')
      .select(BASE_PUBLIC_TRACKING_COLUMNS.join(', '))
      .eq('tracking_token', token.trim())
      .eq('tracking_enabled', true)
      .is('deleted_at', null)
      .in('task_type', [...TRACKABLE_TASK_TYPES])
      .maybeSingle();
    data = retry.data as typeof data;
    error = retry.error;
  }

  if (error) {
    captureMonitoringError(error, { scope: 'publicTrackingLookup' });
    return NextResponse.json(
      { error: 'No se pudo consultar el seguimiento en este momento.' },
      { status: 500, headers: PUBLIC_HEADERS }
    );
  }

  const rawRow = (data ?? null) as
    | (RawTaskForPublicTracking & {
        id?: string;
        tracking_views_count?: number | null;
      })
    | null;

  if (rawRow && isTrackingExpired(rawRow.tracking_expires_at)) {
    return NextResponse.json(
      { error: 'Este enlace de seguimiento ha caducado. Solicita uno nuevo al equipo técnico.' },
      { status: 404, headers: PUBLIC_HEADERS }
    );
  }

  const tracking = projectTaskToPublicTracking(rawRow);

  if (!tracking) {
    return NextResponse.json(
      { error: 'Enlace de seguimiento no disponible o desactivado.' },
      { status: 404, headers: PUBLIC_HEADERS }
    );
  }

  // Registrar consulta discreta de cliente (sin alterar updated_at operativo)
  if (hasExtendedColumns && rawRow?.id) {
    try {
      const nextViews = Math.max(0, Number(rawRow.tracking_views_count ?? 0)) + 1;
      await supabaseAdmin
        .from('tasks')
        .update({
          tracking_views_count: nextViews,
          tracking_last_viewed_at: new Date().toISOString(),
        })
        .eq('id', rawRow.id);
    } catch {
      // Best effort: nunca bloquear la visualización pública del cliente
    }
  }

  return NextResponse.json({ tracking }, { status: 200, headers: PUBLIC_HEADERS });
}
