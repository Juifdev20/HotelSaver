import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { CreditsController } from "./credits.controller";
import { CreditsService } from "./credits.service";
import { AlertesCreditsService } from "./alertes-credits.service";

@Module({
  imports: [PrismaModule],
  controllers: [CreditsController],
  providers: [CreditsService, AlertesCreditsService],
  exports: [CreditsService],
})
export class CreditsModule {}
