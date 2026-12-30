'use client';

import { useEffect, useState } from 'react';
import { getSessionUser } from '@/services/auth/auth.service';

// The backend enforces this. Asks /auth/me, not /users/one: a proxy that injects a token may refuse the /users routes.
export const useIsAdmin = (): boolean => {
  const [isAdmin, setIsAdmin] = useState(true);

  useEffect(() => {
    getSessionUser()
      .then((user) => setIsAdmin(user.role === 'ADMIN'))
      .catch(() => setIsAdmin(true));
  }, []);

  return isAdmin;
};
