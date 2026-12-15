import { createContext } from 'react';
import type { ReviewFlowContextValue } from './types';

export const ReviewFlowContext = createContext<ReviewFlowContextValue | null>(null);
