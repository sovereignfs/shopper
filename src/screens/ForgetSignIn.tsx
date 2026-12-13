'use client';

import { useEffect } from 'react';
import { forgetSignIn } from '../identity';

/** On a page shown only to someone with no session: the device stops opening for whoever was signed in (`src/identity.ts`). Draws nothing. */
export function ForgetSignIn() {
  useEffect(() => void forgetSignIn(), []);
  return null;
}
