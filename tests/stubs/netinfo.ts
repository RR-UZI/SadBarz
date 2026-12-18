// NetInfo for the unit tests: the logic only needs the listener to exist.
const NetInfo = { addEventListener: () => () => {} };
export default NetInfo;
export type NetInfoState = { isConnected: boolean | null; isInternetReachable: boolean | null };
