import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export type AuthUser = {
  sub: string;
  email: string;
  roles: string[];
  /**
   * The session family this access token was minted for — the device, in the
   * sense the session list uses. Present on every v1-authenticated request,
   * because `V1AuthGuard` puts the verified JWT payload here verbatim and
   * `SessionService` always signs one in.
   */
  sid: string;
};

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    return req.user as AuthUser;
  },
);
