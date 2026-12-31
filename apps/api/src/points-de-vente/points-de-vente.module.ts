import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { PointsDeVenteController } from "./points-de-vente.controller";
import { PointsDeVenteService } from "./points-de-vente.service";

@Module({
  imports: [PrismaModule],
  controllers: [PointsDeVenteController],
  providers: [PointsDeVenteService],
  exports: [PointsDeVenteService],
})
export class PointsDeVenteModule {}
