import { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import { compareSync } from 'bcryptjs';
import { db } from './db';
import { users } from './db/schema';
import { eq, sql } from 'drizzle-orm';
import { normalizeEmail } from './email';
import { passwordFingerprint, refreshToken } from './auth-token';

// Compared against when the email is unknown, so a login attempt takes the
// same time whether or not the account exists.
const DUMMY_HASH = '$2b$10$2JaJoFjSIIDy2S6Iz21ou.x3W1EQGV9ie4tps0m4y7/VwOM6zVrvq';

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'Inloggning',
      credentials: {
        email: { label: 'E-post', type: 'email' },
        password: { label: 'Lösenord', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const email = normalizeEmail(credentials.email);
        if (!email) return null;
        // Case-insensitive: rows created before emails were normalised on
        // write may still carry mixed case.
        const user = db.select().from(users).where(sql`lower(${users.email}) = ${email}`).get();
        const valid = compareSync(credentials.password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !valid) return null;

        return {
          id: String(user.id),
          name: user.name,
          email: user.email,
          role: user.role,
          pwd: passwordFingerprint(user.passwordHash),
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = (user as any).role;
        token.id = user.id;
        token.pwd = (user as any).pwd;
        return token;
      }
      // Re-check the account on every session read: demotion, deletion and
      // password resets take effect at once instead of at token expiry
      // (30 days). Returning null revokes the session.
      const id = parseInt(String(token.id ?? ''), 10);
      if (!Number.isInteger(id)) return null as any;
      const row = db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          passwordHash: users.passwordHash,
        })
        .from(users)
        .where(eq(users.id, id))
        .get();
      return refreshToken(token as Record<string, unknown>, row) as any;
    },
    async session({ session, token }) {
      if (!token?.id) return {} as any; // revoked: getServerSession answers null
      if (session.user) {
        (session.user as any).role = token.role;
        (session.user as any).id = token.id;
      }
      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: 'jwt',
  },
};
