import { RouterBroker } from '@api/abstract/abstract.router';
import { metaController } from '@api/server.module';
import { ConfigService, WaBusiness } from '@config/env.config';
import { Logger } from '@config/logger.config';
import { isMetaWebhookAllowed } from '@utils/metaWebhookAuth';
import { Router } from 'express';

export class MetaRouter extends RouterBroker {
  private readonly logger = new Logger('MetaRouter');

  constructor(readonly configService: ConfigService) {
    super();

    if (!configService.get<WaBusiness>('WA_BUSINESS').APP_SECRETS.length)
      this.logger.warn('WA_BUSINESS_APP_SECRETS is empty: /webhook/meta accepts deliveries without a Meta signature');

    this.router
      .get(this.routerPath('webhook/meta', false), async (req, res) => {
        if (req.query['hub.verify_token'] === configService.get<WaBusiness>('WA_BUSINESS').TOKEN_WEBHOOK)
          res.send(req.query['hub.challenge']);
        else res.send('Error, wrong validation token');
      })
      .post(this.routerPath('webhook/meta', false), async (req, res) => {
        const { body } = req;
        const allowed = isMetaWebhookAllowed(
          configService.get<WaBusiness>('WA_BUSINESS'),
          req['rawBody'],
          req.get('x-hub-signature-256'),
          req.get('x-webhook-relay-token'),
        );

        if (!allowed) {
          // The number tells whose messages stopped if an app secret is missing; Meta keeps retrying the delivery.
          const numberId = `${body?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id ?? '-'}`.slice(0, 32);
          this.logger.warn(
            `Meta webhook refused: ${req.get('x-hub-signature-256') ? 'invalid' : 'missing'} signature (number ${JSON.stringify(numberId)})`,
          );

          return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'Invalid signature' });
        }

        try {
          return res.status(200).json(await metaController.receiveWebhook(body));
        } catch (error) {
          this.logger.error(`Meta webhook not accepted, Meta will deliver it again: ${error?.message}`);
          return res.status(503).json({ status: 503, error: 'Service Unavailable' });
        }
      });
  }

  public readonly router: Router = Router();
}
