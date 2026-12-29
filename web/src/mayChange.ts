import { createContext, useContext } from 'react';

/**
 * Whether whoever is here can add, edit and remove things, not only use them. The server has the last
 * word: this only leaves out what it would refuse.
 */
export const MayChange = createContext(true);
export const useMayChange = () => useContext(MayChange);
