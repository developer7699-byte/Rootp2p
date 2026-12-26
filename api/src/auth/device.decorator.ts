import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { DeviceInfo } from './v1/session.service';

/**
 * Which device is making this request, for the session list to label.
 *
 * The IP comes from Express's `req.ip`, which is only derived from
 * `X-Forwarded-For` as far as the configured proxy hop count allows — see
 * `common/trust-proxy.ts`. Reading the header directly would let a caller
 * write whatever address they liked into their own device list.
 *
 * Both fields are advisory labels shown back to the account's owner, never
 * an authorisation input, so a missing or spoofed user agent costs nothing.
 */
export const Device = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): DeviceInfo => {
    const req = ctx.switchToHttp().getRequest<{
      ip?: string;
      headers: Record<string, string | string[] | undefined>;
    }>();

    const agent = req.headers['user-agent'];
    const device = req.headers['x-device-id'];
    const deviceId = Array.isArray(device) ? device[0] : device;

    return {
      /**
       * The browser's own id for itself, so a second sign-in from it
       * replaces that device's session instead of adding another row to the
       * device list. Capped because it is written to a column and shown back
       * to the account's owner; a longer one is junk, not a device.
       */
      deviceId: deviceId && deviceId.length <= 64 ? deviceId : null,
      userAgent: (Array.isArray(agent) ? agent[0] : agent) ?? null,
      ipAddress: req.ip ?? null,
    };
  },
);
