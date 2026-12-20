import { useCallback, useState } from 'react';

const KEY_VOLUNTEER_ID = 'volunteerId';
const KEY_NAME = 'name';

export interface StoredVolunteer {
  id: string;
  name: string;
}

function readVolunteer(): StoredVolunteer | null {
  try {
    const id = localStorage.getItem(KEY_VOLUNTEER_ID);
    const name = localStorage.getItem(KEY_NAME);
    if (id && name) return { id, name };
  } catch {
    // Ignore storage access errors
  }
  return null;
}

export function useVolunteer() {
  const [volunteer, setVolunteerState] = useState<StoredVolunteer | null>(() =>
    readVolunteer()
  );

  const saveVolunteer = useCallback((v: StoredVolunteer) => {
    try {
      localStorage.setItem(KEY_VOLUNTEER_ID, v.id);
      localStorage.setItem(KEY_NAME, v.name);
    } catch {
      // Ignore storage access errors
    }
    setVolunteerState(v);
  }, []);

  const clearVolunteer = useCallback(() => {
    try {
      localStorage.removeItem(KEY_VOLUNTEER_ID);
      localStorage.removeItem(KEY_NAME);
    } catch {
      // Ignore storage access errors
    }
    setVolunteerState(null);
  }, []);

  return { volunteer, saveVolunteer, clearVolunteer };
}
