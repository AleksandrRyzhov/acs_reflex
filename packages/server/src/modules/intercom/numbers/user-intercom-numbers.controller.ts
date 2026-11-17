import { Controller, Get, Param } from '@nestjs/common';
import { entityIdSchema, type UserIntercomNumber } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { RequireFeature } from '../../access/access.decorators';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { IntercomNumbersService } from './intercom-numbers.service';

/**
 * Номера на карточке учётной записи (шаг 211). Здесь, а не в UsersController:
 * ответ — состав справочника домофонии. Право — `users.view`, без `intercom.manage`:
 * карточка оператора и так открыта этому праву, а списки терминалов в ответ не входят.
 */
@Controller('users')
@RequireFeature('intercom')
export class UserIntercomNumbersController {
  constructor(private readonly numbers: IntercomNumbersService) {}

  @Get(':id/intercom-numbers')
  @RequirePermissions('users.view')
  list(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<UserIntercomNumber[]> {
    return this.numbers.numbersOfUser(id);
  }
}
