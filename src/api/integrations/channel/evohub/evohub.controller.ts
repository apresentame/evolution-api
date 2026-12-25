import { MetaController } from '@api/integrations/channel/meta/meta.controller';
import { PrismaRepository } from '@api/repository/repository.service';
import { WAMonitoringService } from '@api/services/monitor.service';
import { ConfigService, EvolutionHub } from '@config/env.config';
import { Logger } from '@config/logger.config';
import * as crypto from 'crypto';

/**
 * EvoHubController — reusa o parser de webhook do Meta verbatim (o hub forwarda o
 * envelope Meta inalterado) e adiciona a validação de HMAC do header
 * X-Hub-Signature-256 sobre o RAW body.
 *
 * Sem EVOLUTION_HUB_WEBHOOK_SECRET a entrega é recusada (no projeto original ela é aceita):
 * a rota é pública e grava mensagem em qualquer conexão oficial, como a /webhook/meta.
 */
export class EvoHubController extends MetaController {
  private readonly hubLogger = new Logger('EvoHubController');

  constructor(
    prismaRepository: PrismaRepository,
    waMonitor: WAMonitoringService,
    private readonly configService: ConfigService,
  ) {
    super(prismaRepository, waMonitor);
  }

  /**
   * Valida o header X-Hub-Signature-256 (`sha256=<hex>`) contra o
   * EVOLUTION_HUB_WEBHOOK_SECRET, computando HMAC-SHA256 sobre o RAW body.
   * Comparação constant-time. Secret vazio → recusa.
   */
  public verifyHmac(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
    const secret = this.configService.get<EvolutionHub>('EVOLUTION_HUB').WEBHOOK_SECRET;

    if (!secret) {
      this.hubLogger.error('EvoHub webhook -> refused: EVOLUTION_HUB_WEBHOOK_SECRET not set');
      return false;
    }

    if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
      this.hubLogger.error('EvoHub webhook -> missing or malformed X-Hub-Signature-256');
      return false;
    }

    if (!rawBody) {
      this.hubLogger.error('EvoHub webhook -> rawBody unavailable (verify callback not wired in main.ts?)');
      return false;
    }

    const mac = crypto.createHmac('sha256', secret);
    mac.update(rawBody);
    const expected = `sha256=${mac.digest('hex')}`;

    const a = Buffer.from(signatureHeader);
    const b = Buffer.from(expected);
    if (a.length !== b.length) {
      return false;
    }
    return crypto.timingSafeEqual(a, b);
  }
}
