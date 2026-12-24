import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const firebaseApp = initializeApp(firebaseConfig);

function createOptimizedFirestore(): Firestore {
  if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
    try {
      return initializeFirestore(
        firebaseApp,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      // Fallback if Firestore was already initialized (e.g., hot reload) or IndexedDB unavailable
      return getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
}

export const db = createOptimizedFirestore();
export const auth = getAuth(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  err: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const safeDetails = {
    error: err instanceof Error ? err.message : String(err),
    operationType,
    path,
    authenticated: Boolean(auth.currentUser),
  };
  console.error('Firestore Error:', JSON.stringify(safeDetails));
  throw err instanceof Error ? err : new Error(safeDetails.error);
}

export async function verifyFirestoreConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    console.error('تعذر الاتصال بقاعدة بيانات Firestore — الجهاز غير متصل بالإنترنت.');
    return false;
  }
  return true;
}
