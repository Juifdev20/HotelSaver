import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { StockModule } from "../stock/stock.module";
import { ProduitsModule } from "../produits/produits.module";
import { ApprovisionnementController } from "./approvisionnement.controller";
import { ApprovisionnementService } from "./approvisionnement.service";

@Module({
  imports: [PrismaModule, StockModule, ProduitsModule],
  controllers: [ApprovisionnementController],
  providers: [ApprovisionnementService],
  exports: [ApprovisionnementService],
})
export class ApprovisionnementModule {}
