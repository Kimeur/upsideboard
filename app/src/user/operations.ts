import { type User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import {
  type GetPaginatedUsers,
  type SetAlertEmails,
  type UpdateIsUserAdminById,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";

const updateUserAdminByIdInputSchema = z.object({
  id: z.string().nonempty(),
  isAdmin: z.boolean(),
});

type UpdateUserAdminByIdInput = z.infer<typeof updateUserAdminByIdInputSchema>;

export const updateIsUserAdminById: UpdateIsUserAdminById<
  UpdateUserAdminByIdInput,
  User
> = async (rawArgs, context) => {
  const { id, isAdmin } = ensureArgsSchemaOrThrowHttpError(
    updateUserAdminByIdInputSchema,
    rawArgs,
  );
  if (!context.user) throw new HttpError(401, "Log in first.");
  if (!context.user.isAdmin) throw new HttpError(403, "Admins only.");
  if (context.user.id === id) {
    throw new HttpError(400, "You can't change your own admin role.");
  }
  return context.entities.User.update({ where: { id }, data: { isAdmin } });
};

type GetPaginatedUsersOutput = {
  users: Pick<User, "id" | "email" | "username" | "isAdmin" | "createdAt">[];
  totalPages: number;
};

const getPaginatorArgsSchema = z.object({
  skipPages: z.number().int().min(0),
  emailContains: z.string().max(200).optional(),
});

type GetPaginatedUsersInput = z.infer<typeof getPaginatorArgsSchema>;

export const getPaginatedUsers: GetPaginatedUsers<
  GetPaginatedUsersInput,
  GetPaginatedUsersOutput
> = async (rawArgs, context) => {
  if (!context.user) throw new HttpError(401, "Log in first.");
  if (!context.user.isAdmin) throw new HttpError(403, "Admins only.");

  const { skipPages, emailContains } = ensureArgsSchemaOrThrowHttpError(
    getPaginatorArgsSchema,
    rawArgs,
  );
  const pageSize = 20;
  const where = emailContains
    ? { email: { contains: emailContains, mode: "insensitive" as const } }
    : {};

  const [users, total] = await prisma.$transaction([
    context.entities.User.findMany({
      where,
      skip: skipPages * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        username: true,
        isAdmin: true,
        createdAt: true,
      },
    }),
    context.entities.User.count({ where }),
  ]);
  return { users, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
};

// The account's own switch for alert and weekly summary emails.
export const setAlertEmails: SetAlertEmails<{ on: boolean }, { alertEmails: boolean }> = async (rawArgs, context) => {
  if (!context.user) throw new HttpError(401, "Log in first.");
  const { on } = ensureArgsSchemaOrThrowHttpError(z.object({ on: z.boolean() }), rawArgs);
  return context.entities.User.update({ where: { id: context.user.id }, data: { alertEmails: on }, select: { alertEmails: true } });
};
