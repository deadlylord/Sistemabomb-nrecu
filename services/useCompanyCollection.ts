import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { subscribeStoreRows, type StoreReadStatus } from './storeSubscriptions';
import { assertTenantData } from './tenantWrites';

// One subscription per authorized store; changes arrive live without rereading
// other companies. The sorted ID key avoids reconnecting on metadata updates.
export function useCompanyCollection<T extends { id: string }>(name: string, storeIds: string[], scope: string, enabled: boolean, setter: Dispatch<SetStateAction<T[]>>, authorizedStoreIds: string[] = storeIds, trackStatus = false): Record<string, StoreReadStatus> {
  const storeKey = JSON.stringify([...storeIds].sort());
  const authorizationKey = JSON.stringify([...authorizedStoreIds].sort());
  const key = JSON.stringify([name, scope, storeKey, authorizationKey]);
  const [read, setRead] = useState<{ key: string; states: Record<string, StoreReadStatus> }>({ key: '', states: {} });
  useEffect(() => {
    if (trackStatus) setRead({ key: enabled ? key : '', states: {} });
    if (!enabled) return;
    let active = true;
    const rows = new Map<string, T[]>();
    let lastMerged: T[] | undefined;
    const ids: string[] = JSON.parse(storeKey);
    const companyScope = { companyId: scope.slice(scope.indexOf(':') + 1), storeIds: new Set<string>(JSON.parse(authorizationKey)) };
    const unsubscribers = ids.map(id => subscribeStoreRows(name, id, scope, items => {
      if (!active) return;
      rows.set(id, items.filter(item => {
        try { assertTenantData(name, item, companyScope); return true; }
        catch { return false; }
      }) as T[]);
      // Evitar actualizaciones si el snapshot no cambió (p. ej. reconexiones/caché).
      const merged = ids.flatMap(store => rows.get(store) || []);
      if (lastMerged && merged.length === lastMerged.length && merged.every((item, index) => item === lastMerged![index])) return;
      lastMerged = merged;
      setter(merged);
    }, trackStatus ? status => {
      if (active) setRead(old => old.key !== key || old.states[id] === status
        ? old : { key, states: { ...old.states, [id]: status } });
    } : undefined));
    return () => { active = false; unsubscribers.forEach(unsubscribe => unsubscribe()); };
  }, [name, storeKey, scope, enabled, setter, authorizationKey, trackStatus, key]);
  return enabled && read.key === key ? read.states : {};
}
