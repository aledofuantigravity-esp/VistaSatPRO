import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_STALE_TASK_DAYS, isTaskStale } from '@/lib/dashboard-helpers';
import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { normalizeSerialNumber } from '@/lib/equipment-history';
import { getEffectiveInstallationScheduledDates } from '@/lib/installation-dates';
import { captureMonitoringError } from '@/lib/monitoring';
import { getEffectiveMerchandiseChecks } from '@/lib/merchandise-checks';
import { getMadridDateKey } from '@/lib/morning-digest';
import { evaluateUserNotificationDelivery } from '@/lib/notification-preferences';
import { normalizeOptionalTime } from '@/lib/task-dates';
import { truncateNotificationText } from '@/lib/task-notification-summary';
import { sendWebPushBatch } from '@/lib/web-push-sender';
import type { Department, Profile, Task, TaskPriority, TaskType } from '@/types/database';

export type ProactiveAlertProfile = Pick<
  Profile,
  'id' | 'role' | 'department' | 'is_active' | 'notification_level' | 'notification_preferences'
>;

export interface ProactiveAlertsSummary {
  installationRemindersSent: number;
  staleDigestsSent: number;
  reincidentAlertsSent: number;
  pushCount: number;
}

function getTomorrowMadridDateKey(now: Date): string {
  const todayKey = getMadridDateKey(now);
  const [y, m, d] = todayKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  utc.setUTCDate(utc.getUTCDate() + 1);
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function pickFallbackActorId(
  recipientId: string,
  candidates: Array<string | null | undefined>,
  profiles: ProactiveAlertProfile[]
): string | null {
  for (const id of candidates) {
    if (id && id !== recipientId) return id;
  }
  const other = profiles.find((p) => p.id !== recipientId);
  return other?.id || null;
}

/**
 * Ejecuta las 3 alertas operativas inteligentes desde el cron diario `/api/sla/check`:
 * 1) Recordatorio 24h antes de instalaciones/montajes programados para mañana (indicando estado del cotejo).
 * 2) Alerta consolidada cada 3 días a coordinación sobre partes estancados (+5 días laborables).
 * 3) Alerta a Tech coordinación si un S/N alcanza >= 3 incidencias RMA/CXC recientes con actividad en 24h.
 */
export async function runProactiveOperationalAlerts(
  supabaseAdmin: SupabaseClient,
  activeProfiles: ProactiveAlertProfile[],
  now: Date = new Date()
): Promise<ProactiveAlertsSummary> {
  const summary: ProactiveAlertsSummary = {
    installationRemindersSent: 0,
    staleDigestsSent: 0,
    reincidentAlertsSent: 0,
    pushCount: 0,
  };

  if (activeProfiles.length === 0) return summary;

  const todayStart = new Date(now);
  todayStart.setUTCHours(0, 0, 0, 0);
  todayStart.setUTCHours(todayStart.getUTCHours() - 2);
  const threeDaysAgoIso = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const fourteenDaysAgoIso = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const oneHundredEightyDaysAgoIso = new Date(now.getTime() - 180 * 86_400_000).toISOString();
  const twentyFourHoursAgoMs = now.getTime() - 86_400_000;
  const tomorrowKey = getTomorrowMadridDateKey(now);

  const [
    { data: openTasksData, error: openErr },
    { data: recentIncidentData, error: incErr },
    { data: sentTodayInstData },
    { data: sentStaleData },
    { data: sentReincidentData },
  ] = await Promise.all([
    supabaseAdmin
      .from('tasks')
      .select(
        'id, code, department, task_type, status, priority, assigned_to, created_by, scheduled_date, scheduled_time, scheduled_dates, suggested_dates, merchandise_check_done, merchandise_check_notes, merchandise_checked_at, merchandise_checked_by, merchandise_checks, created_at, updated_at, customer:customers(name)'
      )
      .is('deleted_at', null)
      .not('status', 'in', '("completed","cancelled")'),
    supabaseAdmin
      .from('tasks')
      .select(
        'id, code, department, task_type, equipment_sn, equipment_ref, created_by, assigned_to, created_at, updated_at, customer:customers(name)'
      )
      .is('deleted_at', null)
      .in('task_type', ['rma_incident', 'cxc_incident'])
      .not('equipment_sn', 'is', null)
      .gte('created_at', oneHundredEightyDaysAgoIso),
    supabaseAdmin
      .from('notifications')
      .select('recipient_id, task_id')
      .gte('created_at', todayStart.toISOString())
      .ilike('title', 'Recordatorio instalación mañana:%'),
    supabaseAdmin
      .from('notifications')
      .select('recipient_id, title')
      .gte('created_at', threeDaysAgoIso)
      .ilike('title', 'Partes estancados (%'),
    supabaseAdmin
      .from('notifications')
      .select('recipient_id, title')
      .gte('created_at', fourteenDaysAgoIso)
      .ilike('title', 'Alerta equipo reincidente:%'),
  ]);

  if (openErr) throw new Error(openErr.message);
  if (incErr) throw new Error(incErr.message);

  const openTasks = (openTasksData || []) as unknown as Task[];
  const inAppRows: Array<Record<string, unknown>> = [];

  // ── 1. Recordatorio previo de instalación / montaje (mañana) ──
  const sentTodayInstKeys = new Set(
    (sentTodayInstData || []).map((r) => `${r.recipient_id}:${r.task_id}`)
  );

  for (const t of openTasks) {
    if (t.task_type !== 'installation' || !t.assigned_to) continue;
    const scheduledDates = getEffectiveInstallationScheduledDates(t);
    if (!scheduledDates.includes(tomorrowKey)) continue;

    const techProfile = activeProfiles.find((p) => p.id === t.assigned_to);
    if (!techProfile || sentTodayInstKeys.has(`${techProfile.id}:${t.id}`)) continue;

    const dept = resolveDepartment(t.department);
    const decision = evaluateUserNotificationDelivery({
      recipient: techProfile,
      actorId: 'system-proactive-alerts',
      task: {
        department: dept,
        assigned_to: t.assigned_to,
        created_by: t.created_by,
        priority: (t.priority || 'medium') as TaskPriority,
        task_type: 'installation' as TaskType,
      },
      eventType: 'sla_alert',
      now,
    });

    if (!decision.inApp && !decision.push) continue;

    const checks = getEffectiveMerchandiseChecks(t);
    const hasDoneCheck = checks.some((c) => c.status === 'done');
    const merchStatusText = hasDoneCheck
      ? 'Cotejo de mercancía confirmado'
      : 'Cotejo de mercancía pendiente (recomendado)';
    const timeTag = normalizeOptionalTime(t.scheduled_time);
    const customerName = t.customer?.name || 'Cliente';
    const kindLabel = dept === 'project' ? 'montaje' : 'instalación';
    const title = truncateNotificationText(
      `Recordatorio instalación mañana: ${t.code}`,
      120
    );
    const body = truncateNotificationText(
      `${customerName}${timeTag ? ` · ${timeTag} h` : ''} — ${kindLabel} acordada para mañana. ${merchStatusText}.`,
      300
    );

    let pushSent = false;
    if (decision.push) {
      const pushRes = await sendWebPushBatch({
        supabaseAdmin,
        userIds: [techProfile.id],
        payload: {
          title,
          body,
          taskId: t.id,
          type: 'sla_alert',
          url: `/tasks/${t.id}`,
        },
        scope: 'proactive_installation_reminder',
        route: '/api/sla/check',
      });
      summary.pushCount += pushRes.pushCount;
      pushSent = pushRes.pushedUserIds.has(techProfile.id);
    }

    if (decision.inApp) {
      const actorId = pickFallbackActorId(
        techProfile.id,
        [t.created_by],
        activeProfiles
      );
      if (actorId) {
        inAppRows.push({
          recipient_id: techProfile.id,
          actor_id: actorId,
          task_id: t.id,
          type: 'sla_alert',
          title,
          body,
          push_sent: pushSent,
        });
        summary.installationRemindersSent += 1;
        sentTodayInstKeys.add(`${techProfile.id}:${t.id}`);
      }
    }
  }

  // ── 2. Alerta consolidada de partes estancados (+5 días laborables) ──
  const sentStaleByDeptAndRecipient = new Set(
    (sentStaleData || []).map((r) => `${r.recipient_id}:${r.title}`)
  );

  for (const dept of ['tech', 'project'] as Department[]) {
    const staleForDept = openTasks.filter(
      (t) => resolveDepartment(t.department) === dept && isTaskStale(t, DEFAULT_STALE_TASK_DAYS, now)
    );
    if (staleForDept.length === 0) continue;

    const deptLabel = DEPARTMENT_META[dept].label;
    const title = truncateNotificationText(
      `Partes estancados (${deptLabel}): ${staleForDept.length} sin movimiento`,
      120
    );
    const previewCodes = staleForDept
      .slice(0, 3)
      .map((t) => t.code)
      .join(', ');
    const body = truncateNotificationText(
      `Hay ${staleForDept.length} parte(s) con +${DEFAULT_STALE_TASK_DAYS} días laborables sin actividad (${previewCodes}${staleForDept.length > 3 ? '...' : ''}). Revisa el Panel General.`,
      300
    );

    const managersForDept = activeProfiles.filter(
      (p) =>
        p.role === 'admin' ||
        (p.role === 'coordinator' && resolveDepartment(p.department) === dept)
    );

    const pushUserIds: string[] = [];
    const inAppRecipientIds: string[] = [];

    for (const manager of managersForDept) {
      if (sentStaleByDeptAndRecipient.has(`${manager.id}:${title}`)) continue;

      const decision = evaluateUserNotificationDelivery({
        recipient: manager,
        actorId: 'system-proactive-alerts',
        task: {
          department: dept,
          assigned_to: null,
          created_by: null,
          priority: 'high',
          task_type: 'task',
        },
        eventType: 'sla_alert',
        now,
      });

      if (decision.push) pushUserIds.push(manager.id);
      if (decision.inApp) inAppRecipientIds.push(manager.id);
    }

    const pushRes = await sendWebPushBatch({
      supabaseAdmin,
      userIds: pushUserIds,
      payload: {
        title,
        body,
        taskId: null,
        type: 'sla_alert',
        url: '/dashboard',
      },
      scope: 'proactive_stale_digest',
      route: '/api/sla/check',
    });
    summary.pushCount += pushRes.pushCount;

    for (const recipientId of inAppRecipientIds) {
      const actorId = pickFallbackActorId(recipientId, [], activeProfiles);
      if (!actorId) continue;
      inAppRows.push({
        recipient_id: recipientId,
        actor_id: actorId,
        task_id: null,
        type: 'sla_alert',
        title,
        body,
        push_sent: pushRes.pushedUserIds.has(recipientId),
      });
      summary.staleDigestsSent += 1;
      sentStaleByDeptAndRecipient.add(`${recipientId}:${title}`);
    }
  }

  // ── 3. Alerta de máquina reincidente (>= 3 RMA/CXC últimos 180 días) ──
  const incidents = (recentIncidentData || []) as unknown as Array<{
    id: string;
    code: string;
    department?: string | null;
    equipment_sn: string | null;
    equipment_ref: string | null;
    created_by: string | null;
    assigned_to: string | null;
    created_at: string;
    updated_at: string;
    customer?: { name?: string | null } | null;
  }>;

  const bySerial = new Map<string, typeof incidents>();
  for (const row of incidents) {
    const sn = normalizeSerialNumber(row.equipment_sn);
    if (!sn) continue;
    const list = bySerial.get(sn) || [];
    list.push(row);
    bySerial.set(sn, list);
  }

  const sentReincidentKeys = new Set(
    (sentReincidentData || []).map((r) => `${r.recipient_id}:${r.title}`)
  );

  for (const [sn, list] of bySerial.entries()) {
    if (list.length < 3) continue;

    const sorted = [...list].sort(
      (a, b) =>
        Date.parse(b.updated_at || b.created_at) -
        Date.parse(a.updated_at || a.created_at)
    );
    const latest = sorted[0];
    const latestActivityMs = Date.parse(latest.updated_at || latest.created_at);
    if (Number.isNaN(latestActivityMs) || latestActivityMs < twentyFourHoursAgoMs) {
      continue;
    }

    const displaySn = latest.equipment_sn?.trim() || sn;
    const title = truncateNotificationText(
      `Alerta equipo reincidente: S/N ${displaySn}`,
      120
    );
    const customerLabel = latest.customer?.name ? ` (${latest.customer.name})` : '';
    const modelLabel = latest.equipment_ref ? ` · ${latest.equipment_ref}` : '';
    const body = truncateNotificationText(
      `El equipo S/N ${displaySn}${modelLabel}${customerLabel} acumula ${list.length} incidencias RMA/CXC en los últimos 180 días. Último parte: ${latest.code}.`,
      300
    );

    const techManagers = activeProfiles.filter(
      (p) =>
        p.role === 'admin' ||
        (p.role === 'coordinator' && resolveDepartment(p.department) === 'tech')
    );

    const pushUserIds: string[] = [];
    const inAppRecipientIds: string[] = [];

    for (const manager of techManagers) {
      if (sentReincidentKeys.has(`${manager.id}:${title}`)) continue;

      const decision = evaluateUserNotificationDelivery({
        recipient: manager,
        actorId: 'system-proactive-alerts',
        task: {
          department: 'tech',
          assigned_to: latest.assigned_to,
          created_by: latest.created_by,
          priority: 'high',
          task_type: 'rma_incident',
        },
        eventType: 'sla_alert',
        now,
      });

      if (decision.push) pushUserIds.push(manager.id);
      if (decision.inApp) inAppRecipientIds.push(manager.id);
    }

    const pushRes = await sendWebPushBatch({
      supabaseAdmin,
      userIds: pushUserIds,
      payload: {
        title,
        body,
        taskId: latest.id,
        type: 'sla_alert',
        url: `/tasks/${latest.id}`,
      },
      scope: 'proactive_reincident_equipment',
      route: '/api/sla/check',
    });
    summary.pushCount += pushRes.pushCount;

    for (const recipientId of inAppRecipientIds) {
      const actorId = pickFallbackActorId(
        recipientId,
        [latest.created_by, latest.assigned_to],
        activeProfiles
      );
      if (!actorId) continue;
      inAppRows.push({
        recipient_id: recipientId,
        actor_id: actorId,
        task_id: latest.id,
        type: 'sla_alert',
        title,
        body,
        push_sent: pushRes.pushedUserIds.has(recipientId),
      });
      summary.reincidentAlertsSent += 1;
      sentReincidentKeys.add(`${recipientId}:${title}`);
    }
  }

  if (inAppRows.length > 0) {
    const { error: insertErr } = await supabaseAdmin
      .from('notifications')
      .insert(inAppRows);
    if (insertErr) {
      captureMonitoringError(insertErr, {
        route: '/api/sla/check',
        scope: 'proactive_alerts_insert',
      });
    }
  }

  return summary;
}
