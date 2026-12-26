import { RouterBroker } from '@api/abstract/abstract.router';
import { authGuard } from '@api/guards/auth.guard';
import { evolutionController } from '@api/server.module';
import { ConfigService } from '@config/env.config';
import { Router } from 'express';

export class EvolutionRouter extends RouterBroker {
  constructor(readonly configService: ConfigService) {
    super();
    // It injects messages into an instance, so the sender must prove itself with the global api key.
    this.router.post(this.routerPath('webhook/evolution', false), authGuard['apikey'], async (req, res) => {
      const { body } = req;
      const response = await evolutionController.receiveWebhook(body);

      return res.status(200).json(response);
    });
  }

  public readonly router: Router = Router();
}
