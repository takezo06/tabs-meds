import { apiBase } from '../sync/api'

/** Whether this build has a server, and so accounts: no offer, People tab, Settings section or sync without one. */
export const accountsEnabled = (): boolean => apiBase() !== ''
