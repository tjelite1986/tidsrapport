import { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import { compareSync } from 'bcryptjs';
import { db } from './db';
import { users } from './db/schema';
import { sql } from 'drizzle-orm';
import { normalizeEmail } from './email';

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
        if (!user) return null;

        const valid = compareSync(credentials.password, user.passwordHash);
        if (!valid) return null;

        return {
          id: String(user.id),
          name: user.name,
          email: user.email,
          role: user.role,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = (user as any).role;
        token.id = user.id;
      }
      return token;
    },
    async session({ session, token }) {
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
