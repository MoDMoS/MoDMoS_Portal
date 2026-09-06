import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PERMISSION_CODES } from '../rbac/rbac.constants';
import { DbViewerService } from './db-viewer.service';

type ExecuteQueryBody = {
  sql?: string;
  acknowledged?: boolean;
  confirmToken?: string | null;
};

@Controller('admin/databases')
@Permissions(PERMISSION_CODES.ADMIN_ACCESS)
export class DbViewerController {
  constructor(private readonly dbViewer: DbViewerService) {}

  @Get()
  listDatabases() {
    return this.dbViewer.listDatabases();
  }

  @Get(':id/tables')
  listTables(@Param('id') id: string) {
    return this.dbViewer.listTables(id);
  }

  @Get(':id/tables/:schema/:table')
  getTableRows(
    @Param('id') id: string,
    @Param('schema') schema: string,
    @Param('table') table: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.dbViewer.getTableRows(id, schema, table, page, limit);
  }

  @Post(':id/query')
  executeQuery(
    @Param('id') id: string,
    @Body() body: ExecuteQueryBody,
    @CurrentUser() user: { userId: string },
  ) {
    return this.dbViewer.executeQuery(id, {
      sql: body.sql ?? '',
      acknowledged: Boolean(body.acknowledged),
      confirmToken: body.confirmToken ?? null,
      userId: user.userId,
    });
  }
}
