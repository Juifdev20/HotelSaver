import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { MediaModule } from "../media/media.module";
import { StockModule } from "../stock/stock.module";
import { ValidationsController } from "./validations.controller";
import { ValidationsService } from "./validations.service";

@Module({
  // MediaModule exporte SupabaseStorageService (pièces justificatives) ; StockModule, le mouvement PERTE d'une perte validée.
  imports: [PrismaModule, MediaModule, StockModule],
  controllers: [ValidationsController],
  providers: [ValidationsService],
  exports: [ValidationsService],
})
export class ValidationsModule {}
