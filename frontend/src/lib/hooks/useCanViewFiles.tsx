'use client';

import { useEffect, useState } from 'react';
import { getSessionUser } from '@/services/auth/auth.service';

// The backend enforces `viewServerFiles`; this only hides a file manager that would look empty.
export const useCanViewFiles = (): boolean => {
  const [canViewFiles, setCanViewFiles] = useState(true);

  useEffect(() => {
    getSessionUser()
      .then((user) => setCanViewFiles(user.role === 'ADMIN' || user.access.permissions.viewServerFiles))
      .catch(() => setCanViewFiles(true));
  }, []);

  return canViewFiles;
};
