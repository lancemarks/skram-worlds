'use client';

import { useEffect, useState } from 'react';
import { getSessionUser } from '@/services/auth/auth.service';

// The backend is what enforces `changeServerVersion`; this only keeps the panel
// from staging a change that would come back as 403.
export const useCanChangeVersion = (): boolean => {
  const [canChangeVersion, setCanChangeVersion] = useState(true);

  useEffect(() => {
    getSessionUser()
      .then((user) => setCanChangeVersion(user.role === 'ADMIN' || user.access.permissions.changeServerVersion))
      .catch(() => setCanChangeVersion(true));
  }, []);

  return canChangeVersion;
};
