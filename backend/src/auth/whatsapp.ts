// ============================================================
// WHATSAPP PHONE VERIFICATION (free: the USER sends the message)
// ============================================================
// 1. start    -> we create a one-off code and a wa.me link
// 2. the user sends that message from their own WhatsApp
// 3. webhook  -> Meta tells us the sender's number and the text
// 4. status   -> if sender === typed number, we return the same
//                phoneVerifiedToken that SMS verification returns
//
// Pending codes are held in memory for 10 minutes. A server restart
// clears them (the user just taps again). This works with ONE backend
// instance; with more than one, move them to the database.
//
// .env: WHATSAPP_NUMBER, WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET
// Local testing only: WHATSAPP_DEV_MODE=true
// ============================================================

import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, HttpCode, HttpStatus, Injectable, Logger, NotFoundException, Post,
  Query, Req, Res, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { IsString, Matches } from 'class-validator';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

const TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 10000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class WhatsappStartDto {
  @IsString()
  @Matches(/^\+?\d{10,15}$/, { message: 'Enter a valid phone number' })
  phone: string;
}

export class WhatsappSessionDto {
  @IsString()
  sessionToken: string;
}

type Pending = {
  phone: string;                        // exactly as typed (register() compares this)
  state: 'pending' | 'mismatch' | 'verified';
  expiresAt: number;
};

// 0803..., +234803..., 234803..., 803... -> 234803...
export function canonicalPhone(input: string): string {
  const plus = input.trim().startsWith('+');
  let p = input.replace(/\D/g, '');
  if (p.startsWith('2340')) p = '234' + p.slice(4);
  else if (!plus && p.startsWith('0')) p = '234' + p.slice(1);
  else if (!plus && p.length === 10 && /^[789]/.test(p)) p = '234' + p;
  return p;
}

@Injectable()
export class WhatsappVerifyService {
  private readonly logger = new Logger(WhatsappVerifyService.name);
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {
    if (this.devMode) {
      this.logger.warn('WHATSAPP_DEV_MODE is ON — verification can be faked. Never use in production.');
    }
  }

  private get devMode(): boolean {
    return process.env.WHATSAPP_DEV_MODE === 'true' && process.env.NODE_ENV !== 'production';
  }

  private sessionSecret(): string {
    return `${this.configService.get<string>('jwt.secret')}:wa`;
  }

  async start(phone: string) {
    const number = (process.env.WHATSAPP_NUMBER || '').replace(/\D/g, '');
    const configured = !!(number && process.env.WHATSAPP_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET);
    if (!configured && !this.devMode) {
      throw new ServiceUnavailableException('WhatsApp verification is not available. Use SMS.');
    }

    const digits = phone.replace(/\D/g, '');
    const existing = await this.prisma.user.findFirst({ where: { phone: { contains: digits.slice(-10) } } });
    if (existing) throw new ConflictException('This phone number is already registered.');

    const now = Date.now();
    for (const [key, p] of this.pending) if (p.expiresAt < now) this.pending.delete(key);
    if (this.pending.size >= MAX_PENDING) {
      throw new ServiceUnavailableException('WhatsApp verification is busy. Use SMS.');
    }

    let code = '';
    for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    this.pending.set(code, { phone, state: 'pending', expiresAt: now + TTL_MS });

    const sessionToken = this.jwtService.sign({ wa: code }, { secret: this.sessionSecret(), expiresIn: '10m' });
    const text = `Verify my phone number for a new TAREVA account. Code: TRV-${code}`;

    return {
      sessionToken,
      link: `https://wa.me/${number || '2340000000000'}?text=${encodeURIComponent(text)}`,
      devMode: this.devMode,
    };
  }

  private readSession(sessionToken: string): string {
    try {
      const p: any = this.jwtService.verify(sessionToken, { secret: this.sessionSecret() });
      if (!p?.wa) throw new Error('bad token');
      return p.wa as string;
    } catch {
      throw new BadRequestException('WhatsApp verification expired. Please start again.');
    }
  }

  status(sessionToken: string) {
    const entry = this.pending.get(this.readSession(sessionToken));
    if (!entry || entry.expiresAt < Date.now()) return { state: 'expired' };
    if (entry.state !== 'verified') return { state: entry.state };

    // Same shape and secret as SMS verification, so register() needs no change.
    const phoneVerifiedToken = this.jwtService.sign(
      { phone: entry.phone, verified: true },
      { secret: this.configService.get('jwt.secret'), expiresIn: '15m' },
    );
    return { state: 'verified', phoneVerifiedToken };
  }

  devConfirm(sessionToken: string) {
    if (!this.devMode) throw new NotFoundException();
    const entry = this.pending.get(this.readSession(sessionToken));
    if (entry) entry.state = 'verified';
    return this.status(sessionToken);
  }

  // Meta's one-time check when you save the webhook URL
  challenge(mode?: string, token?: string, challenge?: string): string {
    const expected = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!expected || mode !== 'subscribe' || token !== expected) throw new ForbiddenException();
    return String(challenge || '');
  }

  // Only Meta knows the app secret, so only Meta can produce this signature.
  checkSignature(rawBody: Buffer | undefined, header: string | undefined) {
    const secret = process.env.WHATSAPP_APP_SECRET;
    if (!secret || !rawBody || !header) throw new ForbiddenException('Invalid signature');
    const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`);
    const got = Buffer.from(header);
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
      throw new ForbiddenException('Invalid signature');
    }
  }

  receive(body: any) {
    for (const entry of body?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        for (const message of change?.value?.messages ?? []) {
          const match = /TRV-([A-Z0-9]{8})/i.exec(message?.text?.body || '');
          if (!match || !message?.from) continue;
          const item = this.pending.get(match[1].toUpperCase());
          if (!item || item.expiresAt < Date.now() || item.state === 'verified') continue;
          item.state = canonicalPhone(`+${message.from}`) === canonicalPhone(item.phone) ? 'verified' : 'mismatch';
        }
      }
    }
  }
}

@ApiTags('Authentication')
@Controller('auth/whatsapp')
export class WhatsappVerifyController {
  constructor(private readonly service: WhatsappVerifyService) {}

  @Post('start')
  @HttpCode(HttpStatus.OK)
  @Throttle({ long: { ttl: 60000, limit: 5 } })
  start(@Body() dto: WhatsappStartDto) {
    return this.service.start(dto.phone);
  }

  @Post('status')
  @HttpCode(HttpStatus.OK)
  status(@Body() dto: WhatsappSessionDto) {
    return this.service.status(dto.sessionToken);
  }

  @Post('dev-confirm')
  @HttpCode(HttpStatus.OK)
  devConfirm(@Body() dto: WhatsappSessionDto) {
    return this.service.devConfirm(dto.sessionToken);
  }

  @Get('webhook')
  @SkipThrottle({ short: true, medium: true, long: true })
  verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: any,
  ) {
    res.status(200).type('text/plain').send(this.service.challenge(mode, token, challenge));
  }

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @SkipThrottle({ short: true, medium: true, long: true })
  webhook(@Req() req: any, @Body() body: any) {
    this.service.checkSignature(req.rawBody, req.headers['x-hub-signature-256']);
    this.service.receive(body);
    return { received: true };
  }
}