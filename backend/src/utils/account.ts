import type { Prisma, UserRole } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { hashPassword } from './password.util.js';
import { generateTempPassword } from './tempPassword.js';

interface NewLogin {
  email: string;
  role: UserRole;
  schoolId: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
}

/**
 * Creates a login with a generated password. The caller returns the password
 * once, to the admin, who passes it on; the owner must replace it at first login.
 */
export async function createLogin(tx: Prisma.TransactionClient, login: NewLogin) {
  const email = login.email.trim().toLowerCase();
  if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new AppError(`${email} already has a login`, 409);
  }
  const temporaryPassword = generateTempPassword();
  const user = await tx.user.create({
    data: {
      email,
      password: await hashPassword(temporaryPassword),
      role: login.role,
      schoolId: login.schoolId,
      mustChangePassword: true,
      profile: {
        create: { firstName: login.firstName, lastName: login.lastName, phone: login.phone },
      },
    },
    select: { id: true, email: true },
  });
  return { userId: user.id, loginEmail: user.email, temporaryPassword };
}
