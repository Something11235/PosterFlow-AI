import { useSyncExternalStore } from 'react';
import { readProfile, subscribeProfiles } from '../lib/serviceProfiles.js';

export function useProfile(owner, area) {
  return useSyncExternalStore(subscribeProfiles, () => readProfile(owner, area));
}
