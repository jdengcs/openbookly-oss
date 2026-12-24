export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
};

export type AuthSession = {
  user: AuthUser | null;
  configured: boolean;
  googleEnabled: boolean;
  error?: string;
};
