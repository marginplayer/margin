import { createContext, useContext } from 'react';
import type { Track } from './types';

export interface QueueActions {
  /** Inserts the track right after the one currently playing. */
  playNext: (track: Track) => void;
  /** Appends the track to the end of the queue. */
  addToQueue: (track: Track) => void;
}

const noop = () => {};

export const QueueActionsContext = createContext<QueueActions>({
  playNext: noop,
  addToQueue: noop,
});

export const useQueueActions = () => useContext(QueueActionsContext);
