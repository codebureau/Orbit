import { createContext, useContext } from 'react';

/**
 * Whether whoever is here can add, edit, remove and share things, not only use them. The server has the last
 * word: this only leaves out what it would refuse.
 */
export const MayChange = createContext(true);

type Thing = { justMe?: true };
/** What only they see is theirs to change, whatever else they can do. */
export const mayChangeIt = (mayChange: boolean, thing?: Thing) =>
  mayChange || thing?.justMe === true;
/** Whether they can change this, or without it, whether they can add and share too. */
export const useMayChange = (thing?: Thing) => mayChangeIt(useContext(MayChange), thing);
