import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { StockModule } from "../stock/stock.module";
import { CaisseModule } from "../caisse/caisse.module";
import { FermeturesController } from "./fermetures.controller";
import { FermeturesService } from "./fermetures.service";

@Module({
  imports: [PrismaModule, StockModule, CaisseModule],
  controllers: [FermeturesController],
  providers: [FermeturesService],
  exports: [FermeturesService],
})
export class FermeturesModule {}
