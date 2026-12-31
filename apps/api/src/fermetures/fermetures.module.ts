import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { StockModule } from "../stock/stock.module";
import { FermeturesController } from "./fermetures.controller";
import { FermeturesService } from "./fermetures.service";

@Module({
  imports: [PrismaModule, StockModule],
  controllers: [FermeturesController],
  providers: [FermeturesService],
  exports: [FermeturesService],
})
export class FermeturesModule {}
