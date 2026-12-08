import { GraphClient } from '@/lib/meta/graph-client';
import { META } from './env';

export function graph() {
  return new GraphClient(META.graphVersion, fetch);
}
