import { z } from "zod";

export const registerSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z.string().min(1, "Name is required").optional(),
});

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export const createProjectSchema = z.object({
  name: z.string().min(1, "Project name is required").max(100),
  description: z.string().max(500).optional(),
  workspaceId: z.string().optional(),
  template: z.enum(["blank", "html", "vite-react", "node-api"]).optional(),
});

export const updateProjectSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  status: z.enum(["IDLE", "BUILDING", "RUNNING", "ERROR", "DEPLOYED", "ARCHIVED"]).optional(),
});

export const fileSchema = z.object({
  path: z.string().min(1, "File path is required"),
  content: z.string().optional(),
  isDirectory: z.boolean().optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type FileInput = z.infer<typeof fileSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(8),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

export const terminalExecSchema = z.object({
  command: z.string().trim().min(1).max(500),
});

export const agentGenerateSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  conversationId: z.string().optional(),
  model: z.string().optional(),
});
