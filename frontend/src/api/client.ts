import * as mockImpl from './mock';
import * as liveImpl from './live';

export const API_MODE: 'mock' | 'live' =
  import.meta.env.VITE_API_MODE === 'live' ? 'live' : 'mock';

const impl = API_MODE === 'live' ? liveImpl : mockImpl;

export const health = impl.health;
export const joinVolunteer = impl.joinVolunteer;
export const getBoard = impl.getBoard;
export const listEvents = impl.listEvents;
export const analyzePhoto = impl.analyzePhoto;
export const createBundle = impl.createBundle;
export const claimBundle = impl.claimBundle;
export const parseNeed = impl.parseNeed;
export const createNeed = impl.createNeed;
export const updateNeed = impl.updateNeed;
export const planRun = impl.planRun;
export const getRun = impl.getRun;
export const replanRun = impl.replanRun;
export const completeStop = impl.completeStop;

export {
  DEMO_RACE_BUNDLE_ID,
  SAMPLE_MESSAGES,
  ensureMockVolunteer,
  getLatestMockRunForVolunteer,
  getMockAiMode,
  setMockAiMode,
} from './mock';
