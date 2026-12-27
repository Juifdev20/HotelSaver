import { Controller, Get } from "@nestjs/common";
import { environnementActuel } from "../common/environnement";

@Controller("health")
export class HealthController {
  @Get()
  check() {
    return {
      status: "ok",
      service: "hotel-chicago-api",
      // « test » ou « production » : les sites et applications de test vérifient qu'ils parlent à la bonne API.
      environnement: environnementActuel(),
      timestamp: new Date().toISOString(),
    };
  }
}
