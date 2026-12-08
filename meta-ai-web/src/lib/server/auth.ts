// Resolves the authenticated owner for route handlers. ownerId = Supabase auth user id (uuid).
import { currentUser } from '@/lib/supabase-server';

export class Unauthorized extends Error {}

export async function requireUser(): Promise<{ ownerId: string; email: string }> {
  const user = await currentUser();
  if (!user) throw new Unauthorized('לא מחובר');
  return { ownerId: user.id, email: user.email ?? '' };
}
