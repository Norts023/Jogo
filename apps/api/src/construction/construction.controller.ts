import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { ConstructionService } from './construction.service';
import { StartBuildDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('building-types')
export class BuildingTypesController {
  constructor(private readonly construction: ConstructionService) {}

  @Get()
  list() {
    return this.construction.listBuildingTypes();
  }
}

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId')
export class ConstructionController {
  constructor(private readonly construction: ConstructionService) {}

  @Get('map')
  map(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.construction.getMap(user.id, companyId);
  }

  @Post('land-slots')
  buyLandSlot(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.construction.buyLandSlot(user.id, companyId);
  }

  @Post('buildings')
  build(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() body: StartBuildDto,
  ) {
    return this.construction.startBuild(user.id, companyId, body.landSlotId, body.buildingTypeId);
  }

  @Post('buildings/:buildingId/upgrade')
  upgrade(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('buildingId', ParseUUIDPipe) buildingId: string,
  ) {
    return this.construction.upgrade(user.id, companyId, buildingId);
  }

  @Post('buildings/:buildingId/demolish')
  demolish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('buildingId', ParseUUIDPipe) buildingId: string,
  ) {
    return this.construction.demolish(user.id, companyId, buildingId);
  }
}
