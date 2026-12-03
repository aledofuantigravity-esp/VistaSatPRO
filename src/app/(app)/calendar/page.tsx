'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shield } from 'lucide-react';
import { OperationalCalendar } from '@/components/calendar/OperationalCalendar';
import { useAuth } from '@/hooks/useAuth';
import { listProfiles, listTasks } from '@/lib/data-service';
import {
  filterProfilesByDepartmentScope,
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
} from '@/lib/departments';
import { useAppCache } from '@/store/app-cache';
import type { Profile, Task } from '@/types/database';

export default function CalendarPage() {
  return <CalendarContent />;
}

function CalendarContent() {
  const { profile } = useAuth();
  const cachedTasks = useAppCache((s) => s.tasks);
  const cachedProfiles = useAppCache((s) => s.profiles);
  const tasksLoadedAt = useAppCache((s) => s.tasksLoadedAt);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);

  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const [profiles, setProfiles] = useState<Profile[]>(cachedProfiles);
  const [loading, setLoading] = useState(!tasksLoadedAt);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  const load = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole) return;
      if (profileRole !== 'admin' && profileRole !== 'coordinator') return;
      await Promise.resolve();
      const hasCached = useAppCache.getState().tasksLoadedAt !== null;
      if (!silent && !hasCached) setLoading(true);
      try {
        const viewer = {
          id: profileId,
          role: profileRole,
          department: profileDepartment,
        } as Profile;
        const [allTasks, allProfiles] = await Promise.all([
          listTasks(viewer, { force: silent }),
          listProfiles({ force: silent }),
        ]);
        setTasks(allTasks);
        setProfiles(allProfiles);
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole, profileDepartment]
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const scopedTasks = useMemo(
    () => filterTasksByDepartmentScope(tasks, effectiveScope),
    [tasks, effectiveScope]
  );

  const scopedProfiles = useMemo(
    () => filterProfilesByDepartmentScope(profiles, effectiveScope),
    [profiles, effectiveScope]
  );

  if (!profile) return null;

  const isCoord = profile.role === 'admin' || profile.role === 'coordinator';
  if (!isCoord) {
    return (
      <div className="p-6 max-w-xl mx-auto">
        <div className="bg-white rounded-md shadow-card p-6 border-l-4 border-danger flex items-start gap-3">
          <Shield size={24} className="text-danger flex-shrink-0" />
          <div>
            <h1 className="text-base font-bold text-charcoal">Acceso restringido</h1>
            <p className="text-sm text-mid-grey mt-1">
              El Calendario Operativo solo está disponible para Administradores y
              Coordinadores SAT.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <div className="h-12 bg-white rounded-md animate-pulse shadow-card" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
        <div className="h-96 bg-white rounded-md animate-pulse shadow-card" />
      </div>
    );
  }

  return (
    <OperationalCalendar
      tasks={scopedTasks}
      technicians={scopedProfiles}
      currentUser={profile}
      departmentScope={effectiveScope}
      onRefresh={() => load(true)}
    />
  );
}
