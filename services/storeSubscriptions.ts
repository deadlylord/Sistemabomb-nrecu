import { collection, onSnapshot, query, where } from './measuredFirestore';
import { db } from '../firebase';

export type StoreReadStatus = 'loading' | 'ready' | 'error';
type Observer = (status: StoreReadStatus) => void;
const subscriptions = new Map<string, { observers: Set<Observer>; status: StoreReadStatus; listeners: Set<(rows: any[]) => void>; rows?: any[]; unsubscribe: () => void; active: boolean }>();
export function subscribeStoreRows(name: string, storeId: string, scope: string, apply: (rows: any[]) => void, observe?: Observer) {
  const key = JSON.stringify([name, storeId, scope]);
  let entry = subscriptions.get(key);
  if (!entry) {
    entry = { observers: new Set(), status: 'loading', listeners: new Set(), unsubscribe: () => {}, active: true };
    subscriptions.set(key, entry);
    const current = entry;
    const notify = (status: StoreReadStatus) => {
      if (!current.active || current.status === status) return;
      current.status = status;
      current.observers.forEach(observer => observer(status));
    };
    const companyId = scope.slice(scope.indexOf(':') + 1);
    const documentCache = new Map<string, any>();
    const target = query(collection(db, name), where('storeId', '==', storeId));
    const receive = (snapshot: import('firebase/firestore').QuerySnapshot) => {
      if (!current.active) return;
      const status = snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites ? 'loading' : 'ready';
      const changes = snapshot.docChanges();
      if (current.rows && !changes.length) return notify(status);
      // Firestore entrega únicamente los documentos modificados desde el snapshot anterior.
      // Conservar referencias de los demás evita reconstruir miles de objetos en cada cambio.
      for (const change of changes) {
        if (change.type === 'removed') {
          documentCache.delete(change.doc.id);
          continue;
        }
        const data = change.doc.data();
        if (data.companyId && data.companyId !== companyId) {
          documentCache.delete(change.doc.id);
        } else {
          documentCache.set(change.doc.id, { ...data, id: change.doc.id });
        }
      }
      const nextRows = snapshot.docs.map(document => documentCache.get(document.id)).filter(Boolean);
      if (current.rows && nextRows.length === current.rows.length &&
          nextRows.every((row, index) => row === current.rows![index])) return notify(status);
      current.rows = nextRows;
      current.listeners.forEach(listener => listener(nextRows));
      notify(status);
    };
    const fail = (error: unknown) => {
      notify('error');
      console.error(`Error loading ${name}:`, error);
    };
    // An existing sales or inventory listener may be shared with CEO Center later.
    current.unsubscribe = name === 'sales' || name === 'inventory'
      ? onSnapshot(target, { includeMetadataChanges: true }, receive, fail)
      : onSnapshot(target, receive, fail);
  }
  entry.listeners.add(apply);
  if (entry.rows) apply(entry.rows);
  if (observe) {
    entry.observers.add(observe);
    observe(entry.status);
  }
  const current = entry;
  return () => {
    current.listeners.delete(apply);
    if (observe) current.observers.delete(observe);
    if (!current.listeners.size) {
      current.active = false; current.unsubscribe(); subscriptions.delete(key);
    }
  };
}
