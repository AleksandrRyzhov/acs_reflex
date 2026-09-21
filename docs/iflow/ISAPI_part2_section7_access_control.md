# ISAPI Value Series — Часть 2: Раздел 7. Access Control (General)

> Продолжение `ISAPI_Controllers_Value_Series.md`.

---

## 7.1 Access Point Unit Management

### 7.1.1 Introduction to the Function

Конфигурации, связанные с access point unit: конфигурация параметров двери, конфигурация secure door control unit, конфигурация устройств доступа, связанных с access point.

### 7.1.2 API Calling Flow

#### 7.1.2 Door Parameter Configuration

1. **Получить access control capability:** `/ISAPI/AccessControl/capabilities`
   - Если узел `isSupportDoorCfg` существует и `true` — устройство поддерживает конфигурацию параметров двери.
   - Если узел `isSupportSearchDoorParams` существует и `true` — устройство поддерживает поиск параметров двери.

2. **Получить параметры конкретной двери:** `GET /ISAPI/AccessControl/Door/param/<doorID>?security=<security>&iv=<iv>`
   Настроить параметры конкретной двери (тип магнитного контакта, тип кнопки выхода, длительность открытия двери): `PUT /ISAPI/AccessControl/Door/param/<doorID>?security=<security>&iv=<iv>`

   **Пакетная конфигурация параметров дверей:** `PUT /ISAPI/AccessControl/Door/Param?format=json&security=<security>&iv=<iv>`
   Поддерживается конфигурация параметров всех дверей, по списку номеров дверей или по зоне.

   Получить capability параметров двери: `GET /ISAPI/AccessControl/Door/param/<doorID>/capabilities`

3. **Поиск параметров двери:** `POST /ISAPI/AccessControl/Door/SearchParams?format=json`
   Получить capability поиска параметров двери: `GET /ISAPI/AccessControl/Door/SearchParams/capabilities?format=json`

#### 7.1.2.2 Pairing Parameters of Secure Door Control Unit

Secure door control unit подключается к устройствам доступа через RS485 для доступа к замкам, предотвращая повреждение устройств доступа неправомерными лицами и их замену на другие устройства, что может привести к потере прав доступа владельцем. Механизм спаривания гарантирует, что secure door control unit может управляться и использоваться только уникально сопряжённым устройством доступа. Кнопка выхода может разорвать пару устройства доступа и secure door control unit.

1. **Получить access control capability:** `/ISAPI/AccessControl/capabilities` — если узел `isSupportDoorSecurityModulePairParams` существует и `true`, устройство поддерживает функцию.

2. **Получить параметры спаривания secure door control unit:**
   `GET /ISAPI/AccessControl/Door/DoorSecurityModulePairParams?format=json`
   Установить параметры управления статусом включения функции спаривания:
   `PUT /ISAPI/AccessControl/Door/DoorSecurityModulePairParams?format=json`
   Получить capability конфигурации параметров спаривания:
   `GET /ISAPI/AccessControl/Door/DoorSecurityModulePairParams/capabilities?format=json`

#### 7.1.2.3 Switch Parameters of Secure Door Control Unit

Функция для подключения нескольких secure door control units к одному устройству доступа, для конфигурации дверей secure door control units.

1. **Получить access control capability:** `/ISAPI/AccessControl/capabilities` — если узел `isSupportDoorSecurityModuleSwitchParams` существует и `true`, устройство поддерживает функцию.

2. **Получить параметры переключения:**
   `GET /ISAPI/AccessControl/Door/DoorSecurityModuleSwitchParams?format=json`
   Настроить параметры переключения дверей, к которым обращается secure door control unit:
   `PUT /ISAPI/AccessControl/Door/DoorSecurityModuleSwitchParams?format=json`
   Получить capability переключения:
   `GET /ISAPI/AccessControl/Door/DoorSecurityModuleSwitchParams/capabilities?format=json`

#### 7.1.2.4 Get Secure Door Control Unit Status

1. `/ISAPI/AccessControl/capabilities` — узел `isSupportModuleStatus` = `true` — поддерживается.
2. Получить статус: `GET /ISAPI/AccessControl/DoorSecurityModule/moduleStatus`
   Capability: `GET /ISAPI/AccessControl/DoorSecurityModule/moduleStatus/capabilities`

#### 7.1.2.5 Parameters of Door Lock Status When Powered Off

1. `/ISAPI/AccessControl/capabilities` — узел `isSupportLockTypeCfg` = `true` — поддерживается.
2. Получить параметры статуса замка при отключении питания:
   `GET /ISAPI/AccessControl/Configuration/lockType?format=json&doorID=<doorID>`
   Настроить статус замка при отключении питания:
   `PUT /ISAPI/AccessControl/Configuration/lockType?format=json&doorID=<doorID>`
   Capability: `GET /ISAPI/AccessControl/Configuration/lockType/capabilities?format=json`

#### 7.1.2.6 Definition Rule of Magnetic Contact Status

1. `/ISAPI/AccessControl/capabilities` — узел `isSupportDoorMagneticDefiniteRule` = `true` — поддерживается.
2. Получить правило: `GET /ISAPI/AccessControl/doorMagneticDefiniteRule?format=json`
   Установить: `PUT /ISAPI/AccessControl/doorMagneticDefiniteRule?format=json`
   Capability: `GET /ISAPI/AccessControl/doorMagneticDefiniteRule/capabilities?format=json`

#### 7.1.2.7 Parameters Configuration of Unlocking Door

Веб-клиент декодера поддерживает разблокировку door station, включая lock 1, lock 2, и lock 1 + lock 2. Сценарий применения: когда door station инициирует звонок на аналоговую трубку, после снятия трубки door station начинает двустороннюю аудиосвязь с 2-wire аналоговой трубкой. После снятия трубки и отправки сигнала декодеру, декодер разблокирует door station, отправляя lock ID.

1. `/ISAPI/AccessControl/capabilities` — узел `isSupportOpenDoorParams` = `true` — поддерживается.
2. Получить параметры разблокировки двери: `GET /ISAPI/AccessControl/Door/OpenDoorParams?format=json`
   Настроить: `PUT /ISAPI/AccessControl/Door/OpenDoorParams?format=json`
   Capability: `GET /ISAPI/AccessControl/Door/OpenDoorParams/capabilities?format=json`

#### 7.1.2.8 Get Lock Parameters

1. `/ISAPI/AccessControl/capabilities` — если `isSupportGetSmartLockParam` и `isSupportWorkStatus` существуют и `true`, поддерживается получение списка информации о smart lock и статуса замка.
2. Список smart lock: `GET /ISAPI/VideoIntercom/SmartLock/lockParam`
   Capability: `GET /ISAPI/VideoIntercom/SmartLock/lockParam/capabilities`
3. Статус замка: `GET /ISAPI/VideoIntercom/WorkStatus`

#### 7.1.2.9 Access Devices Linked to Access Point

Конфигурация устройств доступа, связанных с access point, включая, но не ограничиваясь: card readers, doorbells, door locks, exit buttons и relays. Поддерживается связывание и отвязка устройств доступа.

1. `/ISAPI/AccessControl/capabilities` — если `isSupportDoorLinkageDeviceParams`, `isSupportGetDoorLinkageDeviceNum`, `isSupportSearchAvailableLinkageDoor`, `isSupportDoorLinkageDevice`, `isSupportOneKeyUnbindDoorLinkageDevice`, `isSupportSearchDoorLinkageDeviceList` — `true`, устройство поддерживает получение параметров и числа устройств доступа, связанных с access points, поиск информации о дверях, которые можно связать с устройством доступа, конфигурацию и быструю отвязку устройств доступа, поиск списка устройств доступа, связанных с access points.

2. Получить параметры устройства доступа, связанного с access point:
   `GET /ISAPI/AccessControl/Door/DoorLinkageDeviceParams?format=json`
   Может использоваться для определения поддерживаемого числа устройств доступа, которые могут быть связаны с одним access point.

3. Получить число устройств доступа, связанных с access points:
   `POST /ISAPI/AccessControl/Door/GetDoorLinkageDeviceNum?format=json`
   Может использоваться для поиска числа устройств доступа (включая аномальные), связанных с дверью.
   Capability: `GET /ISAPI/AccessControl/Door/GetDoorLinkageDeviceNum/capabilities?format=json`

4. Поиск списка устройств доступа, связанных с access point:
   `GET /ISAPI/AccessControl/Door/door/<doorID>/SearchDoorLinkageDeviceList?format=json`

5. Конфигурация устройств доступа, связанных с access point:
   `PUT /ISAPI/AccessControl/Door/door/<doorID>/DoorLinkageDevice?format=json`
   Может использоваться для связывания или отвязки устройств доступа.
   Capability: `GET /ISAPI/AccessControl/Door/door/<doorID>/DoorLinkageDevice/capabilities?format=json`

6. Поддержка быстрой отвязки устройств доступа от access point:
   `PUT /ISAPI/AccessControl/Door/door/<doorID>/OneKeyUnbindDoorLinkageDevice?format=json`

7. Поиск информации о дверях, которые можно связать с устройством доступа:
   `POST /ISAPI/AccessControl/Door/SearchAvailableLinkageDoor?format=json`
   Capability: `GET /ISAPI/AccessControl/Door/SearchAvailableLinkageDoor/capabilities?format=json`

---

## 7.2 Arming Information

### 7.2.1 Introduction to the Function

Устройство поддерживает получение информации об armed (постановке на охрану): IP и порт armed-устройства, тип arming, тип протокола.

### 7.2.2 API Calling Flow

1. **Получить функциональную capability access control:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportDeployInfo` возвращён и его значение `"true"`, устройство поддерживает получение информации о arming.

2. **Получить capability информации о arming:**
   `GET /ISAPI/AccessControl/DeployInfo/capabilities`

3. **Получить информацию о arming:**
   `GET /ISAPI/AccessControl/DeployInfo`

---

## 7.3 Authentication Schedule Management

### 7.3.1 Introduction to the Function

Вызывая следующие API, расписание входа/выхода и режим аутентификации можно применить к считывателю карт. Терминал контроля доступа управляется двумя считывателями карт. Например: терминал 1 управляется входным считывателем 1 и выходным считывателем 2; терминал 2 управляется входным считывателем 3 и выходным считывателем 4 и т. д. Считыватель карт n соответствует шаблону расписания n.

В каждом шаблоне расписания можно добавить 1 еженедельное расписание и 4 группы праздничных дней. Приоритет праздничного расписания выше приоритета еженедельного. Еженедельное расписание настраивается по дням недели и 8 различным временным периодам в день. В группу праздничных дней можно добавить 16 различных праздничных расписаний. Каждое праздничное расписание имеет свою начальную/конечную дату, временной период одинаков в диапазоне (можно добавить 8 временных периодов). Контроль доступа может следовать шаблону расписания для управления временем прав персоны.

Для Person Management (Person and Credential Management) приоритет метода аутентификации для персоны выше приоритета authentication schedule. Если метод аутентификации (узел `userVerifyMode`) применён к персоне, персона может входить согласно методу аутентификации для персоны.

### 7.3.2 API Calling Flow

#### 7.3.2.1 Card Reader's Authentication Schedule Configuration

1. **Проверить поддержку конфигурации расписания управления режимом аутентификации считывателя карт:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCardReaderPlan` возвращён и `"true"`, устройство поддерживает конфигурацию расписания управления режимом аутентификации считывателя карт (и также поддерживает конфигурацию шаблонов расписания режима аутентификации считывателя карт).

2. **Установить параметры расписания режима аутентификации считывателя карт:**
   `[GET/PUT] /ISAPI/AccessControl/CardReaderPlan/<cardReaderID>?format=json`
   Значение `cardReaderID` должно совпадать со значением `templateNo`.

3. Если узел `isSupportCardReaderPlan` возвращён и `"false"` — устройство не поддерживает конфигурацию расписания управления режимом аутентификации считывателя карт.

#### 7.3.2.2 Authentication Schedule Template Configuration

1. **Проверить поддержку конфигурации шаблонов расписания режима аутентификации считывателя карт:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportVerifyPlanTemplate` возвращён и `"true"`, устройство поддерживает конфигурацию шаблонов расписания режима аутентификации считывателя карт (и также поддерживает конфигурацию еженедельных расписаний).

2. **Установить параметры шаблона расписания режима аутентификации считывателя карт:**
   `[GET/PUT] /ISAPI/AccessControl/VerifyPlanTemplate/<planTemplateID>?format=json`

3. Если `isSupportVerifyPlanTemplate` возвращён и `"false"` — устройство не поддерживает конфигурацию шаблонов расписания.

#### 7.3.2.3 Weekly Authentication Schedule Template Configuration

1. **Проверить поддержку конфигурации еженедельных расписаний режима аутентификации считывателя карт:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCardRightWeekPlanCfg` возвращён и `"true"`, устройство поддерживает конфигурацию еженедельных расписаний режима аутентификации считывателя карт.

2. **Установить параметры еженедельного расписания режима аутентификации считывателя карт:**
   `[GET/PUT] /ISAPI/AccessControl/VerifyWeekPlanCfg/<weekPlanID>?format=json`

3. Если `isSupportVerifyWeekPlanCfg` возвращён и `"false"` — устройство не поддерживает.

#### 7.3.2.4 Holiday Authentication Group Configuration

1. **Проверить поддержку конфигурации групп праздничных дней расписания управления режимом аутентификации считывателя карт:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportVerifyHolidayGroupCfg` возвращён и `"true"`, устройство поддерживает конфигурацию групп праздничных дней (и также поддерживает конфигурацию праздничных расписаний режима аутентификации считывателя карт).

2. **Установить параметры группы праздничных дней расписания управления режимом аутентификации считывателя карт:**
   `[GET/PUT] /ISAPI/AccessControl/VerifyHolidayGroupCfg/<holidayGroupID>?format=json`

3. Если `isSupportVerifyHolidayGroupCfg` возвращён и `"false"` — устройство не поддерживает.

#### 7.3.2.5 Holiday Authentication Schedule Configuration

1. **Проверить поддержку конфигурации праздничных расписаний режима аутентификации считывателя карт:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportVerifyHolidayPlanCfg` возвращён и `"true"`, устройство поддерживает конфигурацию праздничных расписаний режима аутентификации считывателя карт.

2. **Установить параметры праздничного расписания режима аутентификации считывателя карт:**
   `[GET/PUT] /ISAPI/AccessControl/VerifyHolidayPlanCfg/<holidayPlanID>?format=json`

3. Если `isSupportVerifyHolidayPlanCfg` возвращён и `"false"` — устройство не поддерживает.

---

## 7.4 Card Management

### 7.4.1 Introduction to the Function

Управление картами включает: поиск, применение (apply), добавление, редактирование, удаление, сбор карт.

### 7.4.2 API Calling Flow

#### 7.4.2.1 Check Whether the Device Supports Card Management

Перед вызовом API управления картами убедитесь, что устройство поддерживает управление картами.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCardInfo` возвращён и `"true"`, устройство поддерживает управление картами.
2. Поиск, применение, добавление, редактирование и удаление карт.
3. Если `isSupportCardInfo` возвращён и `"false"` — устройство не поддерживает управление картами.

**Примечания:**
- Перед применением, добавлением или редактированием карт на устройстве убедитесь, что связанная информация о персоне, привязанная к person ID, уже применена на устройстве.
- Значение узла `numberPerPerson`, возвращаемого при вызове `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — максимальное число карт, поддерживаемых на персону. Если возвращённое значение `255` — число карт на персону не ограничено. Если узел не возвращён — максимальное число карт, которые можно применить — `5`.
- Управление картами разной длины номера карты через `[GET/PUT] /ISAPI/AccessControl/CardVerificationRule?format=json`.

#### 7.4.2.2 Card Search

Функция поиска карт — для поиска числа карт и информации о картах, применённых на устройстве.

> **Примечание:** Значение узла `maxRecordNum`, возвращаемого при вызове `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — максимальное число карт, поддерживаемых устройством.

1. **Проверить поддержку поиска карт:** `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — если значение узла `supportFunction` содержит `"get"`, устройство поддерживает поиск карт.

2. **Поиск числа карт конкретных персон:**
   `GET /ISAPI/AccessControl/CardInfo/Count?format=json&employeeNo=<employeeNo>`
   Возвращаемое значение узла `cardNumber` — число карт, добавленных для указанных персон.

3. **Поиск числа карт всех персон:**
   `GET /ISAPI/AccessControl/CardInfo/Count?format=json`
   Возвращаемое значение узла `cardNumber` — число карт, добавленных для всех персон.

4. **Поиск информации о картах:**
   `POST /ISAPI/AccessControl/CardInfo/Search?format=json`
   Информация о картах возвращается постранично.

5. Если значение `supportFunction` не содержит `"get"` — устройство не поддерживает поиск карт.

#### 7.4.2.3 Card Applying

Информация о карте может быть применена к устройству через функцию применения карты (card applying). Если карта уже добавлена на устройство — информация о карте будет отредактирована; если карта не добавлена — информация о карте будет добавлена на устройство.

> **Примечание:** проверить, добавлена ли карта на устройство, через узел `cardNo`, возвращаемый после вызова API применения карты.

1. **Проверить поддержку применения карт:** `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — если значение `supportFunction` содержит `"setUp"`, устройство поддерживает применение карт.

2. **Применить информацию о карте:** `PUT /ISAPI/AccessControl/CardInfo/SetUp?format=json`

3. Если `supportFunction` не содержит `"setUp"` — не поддерживается.

#### 7.4.2.4 Card Adding

Информация о карте может быть добавлена на устройство через функцию добавления карты. Если карта уже добавлена — устройство вернёт ошибку; если карта не добавлена — информация будет добавлена.

> **Примечание:** проверить, добавлена ли карта, через узел `cardNo`, возвращаемый после вызова API добавления карты.

1. **Проверить поддержку добавления карт:** `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — если `supportFunction` содержит `"post"`, поддерживается.

2. **Добавить информацию о карте:** `POST /ISAPI/AccessControl/CardInfo/Record?format=json`

3. Если `supportFunction` не содержит `"post"` — не поддерживается.

#### 7.4.2.5 Card Information Editing

Информация о карте на устройстве может быть отредактирована. Если карта уже добавлена — информация будет отредактирована; если не добавлена — устройство вернёт ошибку.

> **Примечание:** проверить, добавлена ли карта, через узел `cardNo`, возвращаемый после вызова API редактирования.

1. **Проверить поддержку редактирования:** `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — если `supportFunction` содержит `"put"`, поддерживается.

2. **Редактировать информацию о карте:** `PUT /ISAPI/AccessControl/CardInfo/Modify?format=json`

3. Если `supportFunction` не содержит `"put"` — не поддерживается.

#### 7.4.2.6 Card Deleting

Информация о карте на устройстве может быть удалена через функцию удаления карты. Устройство не вернёт ошибку, если карта для удаления не добавлена на устройство.

1. **Проверить поддержку удаления:** `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` — если `supportFunction` содержит `"delete"`, поддерживается.

2. **Удалить карты:** `PUT /ISAPI/AccessControl/CardInfo/Delete?format=json` — если вызов успешен, устройство удалило карты.

3. Если `supportFunction` не содержит `"delete"` — не поддерживается.

#### 7.4.2.7 Card Collecting

Функция сбора карт — для сбора номера карты, типа карты и т. д.

Для дверей контроля доступа или этажей управления лифтом можно задать шаблоны расписания. Информация шаблона расписания включает временной период и статус (remain open, remain closed, sleep, normal). Конфигурация расписания управления дверью не обязательна. Если не настроена — по умолчанию нет конфигурации устройства с правами для всех дверей. Приоритет удалённого управления дверью выше приоритета расписания управления дверью. Операция удалённого управления дверью может действовать, когда дверь в статусе remain open/closed, sleep и normal.

1. **Проверить поддержку сбора карт:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCaptureCardInfo` возвращён и `"true"`, устройство поддерживает сбор карт.

2. **Собрать информацию о карте:** `GET /ISAPI/AccessControl/CaptureCardInfo?format=json`

3. Если `isSupportCaptureCardInfo` возвращён и `"false"` — устройство не поддерживает сбор карт.

---

## 7.5 Door Control Schedule Management

### 7.5.1 Introduction to the Function

Каждый шаблон расписания может быть связан с одним еженедельным расписанием и четырьмя группами праздничных дней. Приоритет праздничного расписания выше приоритета еженедельного. Еженедельное расписание настраивается временными периодами с понедельника по воскресенье, поддерживается 8 разных временных периодов в день. Группа праздничных дней может быть связана с 16 разными праздничными расписаниями. Каждое праздничное расписание настраивается с одной начальной и конечной датой праздника, временной период доступа одинаков для каждого дня (до 8 временных периодов). Этот шаблон расписания настраивается для управления правами доступа.

### 7.5.2 API Calling Flow

#### 7.5.2.1 Configure Door Control Schedule

1. **Проверить поддержку конфигурации расписания управления дверью:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportDoorStatusPlan` возвращён и `"true"`, устройство поддерживает конфигурацию расписания управления дверью (и также поддерживает конфигурацию шаблона расписания управления дверью).

2. **Установить расписание управления дверью:**
   `[GET/PUT] /ISAPI/AccessControl/DoorStatusPlan/<doorID>?format=json`

3. Если `isSupportDoorStatusPlan` возвращён и `"false"` — не поддерживается.

#### 7.5.2.2 Configure Door Control Schedule Template

1. **Проверить поддержку конфигурации шаблона расписания управления дверью:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportDoorStatusPlanTemplate` возвращён и `"true"`, устройство поддерживает конфигурацию шаблона расписания управления дверью (и также должно поддерживать конфигурацию шаблона статуса двери).

2. **Получить и установить параметры шаблона расписания управления дверью:**
   `[GET/PUT] /ISAPI/AccessControl/DoorStatusPlanTemplate/<planTemplateID>?format=json`

3. Если `isSupportDoorStatusPlanTemplate` возвращён и `"false"` — не поддерживается.

#### 7.5.2.3 Configure Door Control Weekly Schedule

1. **Проверить поддержку конфигурации еженедельного расписания управления дверью:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportDoorStatusWeekPlanCfg` возвращён и `"true"`, устройство поддерживает эту функцию.

2. **Установить параметры еженедельного расписания управления дверью:**
   `[GET/PUT] /ISAPI/AccessControl/DoorStatusWeekPlanCfg/<weekPlanID>?format=json`

3. Если `isSupportDoorStatusWeekPlanCfg` возвращён и `"false"` — не поддерживается.

#### 7.5.2.4 Configure Door Control Holiday Group

1. **Проверить поддержку конфигурации группы праздничных дней управления дверью:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportDoorStatusHolidayGroupCfg` возвращён и `"true"`, устройство поддерживает конфигурацию группы праздничных дней управления дверью (и также поддерживает конфигурацию праздничного расписания управления дверью).

2. **Установить параметры конфигурации группы праздничных дней расписания управления дверью:**
   `[GET/PUT] /ISAPI/AccessControl/DoorStatusHolidayGroupCfg/<holidayGroupID>?format=json`

3. Если `isSupportDoorStatusHolidayGroupCfg` возвращён и `"false"` — не поддерживается.

#### 7.5.2.5 Configure Door Control Holiday Schedule

Устройство поддерживает связывание конкретных действий при срабатывании событий контроля доступа. Действия связывания включают: событие, номер карты, MAC-адрес, employee No. Например, для события: если персона аутентифицирована устройством, дверь откроется для этой персоны.

1. **Проверить поддержку конфигурации праздничного расписания управления дверью:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportDoorStatusHolidayPlanCfg` возвращён и `"true"`, устройство поддерживает эту функцию.

2. **Установить параметры праздничного расписания управления дверью:**
   `[GET/PUT] /ISAPI/AccessControl/DoorStatusHolidayPlanCfg/<holidayPlanID>?format=json`

3. Если `isSupportDoorStatusHolidayPlanCfg` возвращён и `"false"` — не поддерживается.

---

## 7.6 Event and Card Linkage Parameters

### 7.6.1 Introduction to the Function

Устройство поддерживает связывание конкретных действий при срабатывании событий контроля доступа. Действия связывания включают: event, card No., MAC address, employee No. Например, для события: если персона аутентифицирована устройством, дверь откроется для этой персоны.

### 7.6.2 API Calling Flow

#### 7.6.2.1 Configure Parameters of Event and Card Linkage

1. **Получить функциональную capability access control:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportEventCardLinkageCfg` возвращён и `"true"`, устройство поддерживает конфигурацию параметров event и card linkage.

2. **Получить capability конфигурации event и card linkage:**
   `GET /ISAPI/AccessControl/EventCardLinkageCfg/capabilities?format=json`

3. **Получить и установить параметры event и card linkage:**
   `GET|PUT /ISAPI/AccessControl/EventCardLinkageCfg/<ACEID>?format=json`

#### 7.6.2.2 Search for Parameters of Event and Card Linkage

1. `GET /ISAPI/AccessControl/capabilities` — узел `isSupportEventCardLinkageCfgSearch` = `"true"` — поддерживается поиск.
2. Capability поиска: `GET /ISAPI/AccessControl/EventCardLinkageCfg/search/capabilities?format=json`
3. Поиск параметров: `POST /ISAPI/AccessControl/EventCardLinkageCfg/search?format=json`

#### 7.6.2.3 Delete Parameters of Specific Event and Card Linkage

1. `GET /ISAPI/AccessControl/capabilities` — узел `isSupportEventCardLinkageCfgDelete` = `"true"` — поддерживается удаление.
2. Удалить параметры конкретного event и card linkage: `PUT /ISAPI/AccessControl/EventCardLinkageCfgDelete?format=json`

#### 7.6.2.4 Get List of Event and Card Linkage ID

1. `GET /ISAPI/AccessControl/capabilities` — узел `isSupportEventCardNoList` = `true` — поддерживается получение списка ID events и card linkage.
2. Capability списка: `GET /ISAPI/AccessControl/EventCardNoList/capabilities?format=json`
3. Список: `GET /ISAPI/AccessControl/EventCardNoList?format=json`

#### 7.6.2.5 Optimize Event

1. `GET /ISAPI/AccessControl/capabilities` — узел `isSupportEventOptimizationCfg` = `"true"` — поддерживается оптимизация событий.
2. Capability конфигурации оптимизации: `GET /ISAPI/AccessControl/EventOptimizationCfg/capabilities?format=json`
3. Параметры конфигурации оптимизации событий: `GET|PUT /ISAPI/AccessControl/EventOptimizationCfg?format=json`

---

## 7.7 Face Picture Management

### 7.7.1 Introduction to the Function

Управление изображениями лиц включает: поиск, применение, добавление, редактирование, удаление, сбор изображений лиц.

### 7.7.2 API Calling Flow

#### 7.7.2.1 Check Whether the Device Supports Face Picture Management

Перед вызовом API убедитесь, что устройство поддерживает управление изображениями лиц.

1. **Проверить:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportFDLib` возвращён и `"true"`, поддерживается.
2. Поиск, применение, добавление, редактирование, удаление изображений лиц.
3. Если `isSupportFDLib` возвращён и `"false"` — не поддерживается.

**Примечания:**
- Перед применением, добавлением или редактированием информации о фото лица на устройстве убедитесь, что связанная информация о персоне, привязанная к person ID, уже применена, и что у устройства есть библиотека изображений лиц: `GET /ISAPI/Intelligent/FDLib?format=json` (если библиотеки нет — создать: `POST /ISAPI/Intelligent/FDLib?format=json`), ID библиотеки изображений лиц, снятых в видимом свете (FDID) — `1`.
- Если значение узла `mode`, возвращаемого при вызове `GET /ISAPI/AccessControl/FaceRecognizeMode/capabilities?format=json`, содержит `"deepMode"` — устройство поддерживает deep mode, сравнивающий изображения лиц, снятые в инфракрасном свете. Для устройств с поддержкой deep mode: если ID библиотеки лиц (FDID) = `2`, изображения лиц в инфракрасном свете применяются к библиотеке и используются для сравнения; если FDID = `1`, изображения лиц в видимом свете применяются к библиотеке и отображаются на устройстве.
- Переключение между deep mode и normal mode: `[GET/PUT] /ISAPI/AccessControl/FaceRecognizeMode?format=json` — режимы переключаются через узел `mode`.

#### 7.7.2.2 Face Picture Search

Функция поиска изображений лиц — для поиска числа изображений лиц и информации о них, добавленных на устройство.

> **Примечание:** значение узла `FDRecordDataMaxNum`, возвращаемого при вызове `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` — максимальное число изображений лиц, поддерживаемых устройством.

1. **Проверить поддержку:** `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` — если `supportFunction` содержит `"get"`, поддерживается.

2. **Поиск числа изображений лиц в конкретной библиотеке:**
   `GET /ISAPI/Intelligent/FDLib/Count?format=json&FDID=<FDID>&faceLibType=<faceLibType>`
   Значение узла `recordDataNumber` — число добавленных изображений лиц указанной библиотеки.

3. **Поиск числа изображений лиц во всех библиотеках:**
   `GET /ISAPI/Intelligent/FDLib/Count?format=json`

4. **Поиск информации об изображениях лиц:**
   `POST /ISAPI/Intelligent/FDLib/FDSearch?format=json`
   Информация возвращается постранично.

5. Если `supportFunction` не содержит `"get"` — не поддерживается.

#### 7.7.2.3 Face Picture Applying

Информация об изображении лица может быть применена к устройству через функцию применения. Если фото лица уже добавлено — информация будет отредактирована; если не добавлено — будет добавлена.

> **Примечание:** проверить, добавлено ли фото лица, через узел `FPID`, возвращаемый при вызове API применения, и связать фото лица с информацией о персоне через узел `FPID` в управлении изображениями лиц и узел `employeeNo` в управлении персонами.

1. **Проверить поддержку:** `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` — если `supportFunction` содержит `"setUp"`, поддерживается.
2. **Применить информацию:** `PUT /ISAPI/Intelligent/FDLib/FDSetUp?format=json`
3. Если `supportFunction` не содержит `"setUp"` — не поддерживается.

#### 7.7.2.4 Face Picture Adding

Информация о фото лица может быть добавлена на устройство. Если фото уже добавлено — устройство вернёт ошибку; если нет — информация добавляется.

> **Примечание:** проверить, добавлено ли фото лица, через узел `FPID`, возвращаемый при вызове API добавления, и связать фото с персоной через `FPID` и `employeeNo`.

1. **Проверить поддержку:** `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` — если `supportFunction` содержит `"post"`, поддерживается.
2. **Добавить информацию:** `POST /ISAPI/Intelligent/FDLib/FaceDataRecord?format=json`
3. Если `supportFunction` не содержит `"post"` — не поддерживается.

#### 7.7.2.5 Face Picture Information Editing

Информация о фото лица на устройстве может быть отредактирована. Если фото уже добавлено — будет отредактировано; если нет — устройство вернёт ошибку.

> **Примечание:** проверить наличие через узел `FPID`.

1. **Проверить поддержку:** `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` — если `supportFunction` содержит `"put"`, поддерживается.
2. **Редактировать:** `PUT /ISAPI/Intelligent/FDLib/FDModify?format=json`
3. Если `supportFunction` не содержит `"put"` — не поддерживается.

#### 7.7.2.6 Face Picture Deleting

Информация о фото лица может быть удалена. Устройство не вернёт ошибку, если фото для удаления не добавлено.

> **Примечание:** все библиотеки изображений лиц и информация в них могут быть удалены через: `DELETE /ISAPI/Intelligent/FDLib?format=json`.

1. **Проверить поддержку:** `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` — если `supportFunction` содержит `"delete"`, поддерживается.
2. **Удалить:** `PUT /ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json&FDID=<FDID>&faceLibType=<FDType>` — если успешно, устройство удалило изображения.
3. Если `supportFunction` не содержит `"delete"` — не поддерживается.

#### 7.7.2.7 Face Picture Collecting

Данные фото лица, оценки качества фото лица и т. д. можно собрать через функцию сбора.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCaptureFace` возвращён и `"true"`, устройство поддерживает сбор изображений лиц (снятых в видимом свете). Если узел `isSupportCaptureInfraredFace` возвращён и `"true"`, поддерживается сбор изображений лиц (снятых в инфракрасном свете).

2. **Собрать информацию:** `POST /ISAPI/AccessControl/CaptureFaceData`
   - Если возвращён узел `captureProgress` со значением `100` — фото собрано, бинарные данные или URL собранного фото будут разобраны.
   - Если возвращён узел `captureProgress` со значением `0` — фото не собрано, нужно получать прогресс сбора.

3. **Получить прогресс сбора:** `GET /ISAPI/AccessControl/CaptureFaceData/Progress` — повторно вызывать этот API для получения прогресса.
   Повторно вызывать до тех пор, пока `captureProgress` не вернёт `100` (фото собрано) — тогда бинарные данные и URL будут разобраны.
   Если `captureProgress` = `0` и `isCurRequestOver` = `true` — сбор фото не удался, прекратить вызовы.

4. Если `isSupportCaptureFace` возвращён и `"false"` — не поддерживается.

---

## 7.8 Fingerprint Management

### 7.8.1 Introduction to the Function

Управление отпечатками пальцев включает: поиск, применение, удаление, сбор отпечатков.

### 7.8.2 API Calling Flow

#### 7.8.2.1 Check Whether the Device Supports Fingerprint Management

1. **Проверить:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportFingerPrintCfg` возвращён и `"true"`, поддерживается.
2. Поиск, применение, добавление, редактирование отпечатков.
3. Если `isSupportFingerPrintCfg` возвращён и `"false"` — не поддерживается.

**Примечания:**
- Перед применением информации об отпечатке убедитесь, что связанная информация о персоне уже применена.
- Максимальное число отпечатков, которые можно применить на персону — **10**.

#### 7.8.2.2 Fingerprint Search

Функция поиска отпечатков — для поиска числа и информации об отпечатках, добавленных на устройство.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/FingerPrintCfg/capabilities?format=json` — если вызов успешен, устройство поддерживает поиск отпечатков.

2. **Поиск числа отпечатков конкретных персон:**
   `GET /ISAPI/AccessControl/FingerPrint/Count?format=json&employeeNo=<employeeNo>`
   Значение узла `numberOfFP` — число добавленных отпечатков указанных персон.

3. **Поиск числа отпечатков всех персон:**
   `GET /ISAPI/AccessControl/FingerPrint/Count?format=json`

4. **Поиск информации об отпечатках:**
   `POST /ISAPI/AccessControl/FingerPrintUpload?format=json`
   Информация возвращается постранично. Если значение дочернего узла `status` узла `FingerPrintInfo` = `"NoFP"` — все данные об отпечатках возвращены.

5. Если вызов не удался — не поддерживается.

**Примечания:**
- Значение узла `fingerPrintCapacity`, возвращаемого при `GET /ISAPI/AccessControl/CardReaderCfg/<cardReaderID>?format=json` — максимальное число отпечатков, поддерживаемых считывателем карт.
- Значение узла `fingerPrintNum` — число отпечатков, добавленных на считыватель карт.

#### 7.8.2.3 Fingerprint Applying

Информация об отпечатке может быть применена к устройству. Если отпечаток уже добавлен — будет отредактирован; если нет — будет добавлен.

> **Примечание:** проверить наличие через узлы `employeeNo` и `fingerPrintID`, возвращаемые после вызова API применения.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/FingerPrintCfg/capabilities?format=json` — если узел `isSupportSetUp` возвращён и `"true"`, поддерживается.
2. **Применить:** `POST /ISAPI/AccessControl/FingerPrint/SetUp?format=json`
3. Если `isSupportSetUp` = `false` — не поддерживается.

#### 7.8.2.4 Fingerprint Adding

Информация об отпечатке может быть добавлена. Если уже добавлен — устройство вернёт ошибку; если нет — добавляется.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/FingerPrintCfg/capabilities?format=json` — если успешно, поддерживается.

2. **Добавить информацию:** `POST /ISAPI/AccessControl/FingerPrintDownload?format=json` — если успешно, устройство начало выполнение добавления, но это не означает, что отпечаток уже добавлен.

3. **Получить прогресс добавления:** `GET /ISAPI/AccessControl/FingerPrintProgress?format=json` — повторно вызывать для получения прогресса.

4. Если вызов не удался — не поддерживается.

> **Примечание:** проверить наличие через узлы `employeeNo` и `fingerPrintID`.

#### 7.8.2.5 Fingerprint Information Editing

Информация об отпечатке на устройстве может быть отредактирована. Если уже добавлен — будет отредактирован; если нет — устройство вернёт ошибку.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/FingerPrintCfg/capabilities?format=json` — если успешно, поддерживается.
2. **Редактировать:** `POST /ISAPI/AccessControl/FingerPrintModify?format=json`
3. Если вызов не удался — не поддерживается.

**Примечания:**
- Проверить наличие через `employeeNo` и `fingerPrintID`.
- При редактировании информации об отпечатке редактируются только параметры отпечатка — данные отпечатка **не** редактируются.

#### 7.8.2.6 Fingerprint Deleting

Информация об отпечатке может быть удалена. Устройство не вернёт ошибку, если отпечаток для удаления не добавлен.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportFingerPrintDelete` возвращён и `"true"`, поддерживается.

2. **Удалить информацию:** `PUT /ISAPI/AccessControl/FingerPrint/Delete?format=json` — если успешно, устройство начало выполнение удаления, но это не означает, что отпечатки уже удалены.

3. **Получить прогресс удаления:** `GET /ISAPI/AccessControl/FingerPrint/DeleteProcess?format=json` — повторно вызывать для получения прогресса.

4. Если `isSupportFingerPrintDelete` = `"false"` — не поддерживается.

#### 7.8.2.7 Fingerprint Collecting

Функция сбора отпечатков — для сбора данных отпечатка, качества отпечатка и т. д.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCaptureFingerPrint` возвращён и `"true"`, поддерживается.
2. **Собрать информацию:** `POST /ISAPI/AccessControl/CaptureFingerPrint`
3. Если `isSupportCaptureFingerPrint` возвращён и `"false"` — не поддерживается.

---

## 7.9 Iris Data Management

### 7.9.1 Introduction to the Function

Управление данными радужной оболочки глаза включает: поиск, применение, добавление, редактирование, удаление, сбор данных.

### 7.9.2 API Calling Flow

#### 7.9.2.1 Check Whether the Device Supports Iris Data Management

1. **Проверить:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportIrisInfo` возвращён и `true`, поддерживается.
2. Поиск, применение, добавление, редактирование, удаление данных радужки.
3. Если `isSupportIrisInfo` = `false` — не поддерживается.

**Примечания:**
- Перед применением, добавлением, редактированием данных радужки убедитесь, что связанная информация о персоне уже применена.
- Данные до двух радужек на персону (два глаза) можно применить на устройство.

#### 7.9.2.2 Iris Data Search

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/IrisInfo/capabilities?format=json` — если узел `supportFunction` возвращён и содержит `"get"`, поддерживается.

2. **Поиск числа радужек:** `GET /ISAPI/AccessControl/IrisInfo/count?format=json` — значение узла `IrisNumber` — число добавленных радужек на устройстве.

3. **Поиск информации о радужках:** `POST /ISAPI/AccessControl/IrisInfo/search?format=json` — информация возвращается постранично.

4. Если `supportFunction` не содержит `"get"` — не поддерживается.

> **Примечание:** значение узла `maxRecordNum`, возвращаемого при `GET /ISAPI/AccessControl/IrisInfo/capabilities?format=json` — максимальное число радужек, поддерживаемых устройством.

#### 7.9.2.3 Iris Data Applying

Функция применения данных радужки — применяет информацию радужки к устройству. Если данные радужки уже применены — информация будет отредактирована; если нет — будет добавлена.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/IrisInfo/capabilities?format=json` — если `supportFunction` содержит `"setUp"`, поддерживается.
2. **Применить:** `PUT /ISAPI/AccessControl/IrisInfo/setup?format=json`
3. Если `supportFunction` не содержит `"setUp"` — не поддерживается.

> **Примечание:** проверить наличие через узлы `employeeNo` и `id`.

#### 7.9.2.4 Iris Data Adding

Функция добавления данных радужки. Если уже добавлены — устройство вернёт ошибку; если нет — добавляются.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/IrisInfo/capabilities?format=json` — если `supportFunction` содержит `"post"`, поддерживается.
2. **Добавить:** `POST /ISAPI/AccessControl/IrisInfo/record?format=json`
3. Если `supportFunction` не содержит `"post"` — не поддерживается.

#### 7.9.2.5 Iris Data Editing

Функция редактирования применённой информации о радужке. Если данные уже добавлены — будут отредактированы; если нет — устройство вернёт ошибку.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/IrisInfo/capabilities?format=json` — если `supportFunction` содержит `"put"`, поддерживается.
2. **Редактировать:** `PUT /ISAPI/AccessControl/IrisInfo/modify?format=json`
3. Если `supportFunction` не содержит `"put"` — не поддерживается.

#### 7.9.2.6 Iris Data Deleting

Функция удаления применённой информации о радужке. Устройство не вернёт ошибку, если данные для удаления не применены.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/IrisInfo/capabilities?format=json` — если `supportFunction` содержит `"delete"`, поддерживается.
2. **Удалить:** `PUT /ISAPI/AccessControl/IrisInfo/delete?format=json` — если успешно, информация удалена.
3. Если `supportFunction` не содержит `"delete"` — не поддерживается.

#### 7.9.2.7 Iris Data Collecting

Функция сбора данных и информации о радужке.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCaptureIrisData` возвращён и `"true"`, поддерживается.
2. **Собрать информацию:** `POST /ISAPI/AccessControl/captureIrisData?format=json` — если успешно, устройство начало выполнение сбора.
3. **Получить прогресс:** `GET /ISAPI/AccessControl/captureIrisData/progress?format=json` — повторно вызывать до `captureProgress` = `100` (сбор завершён).
4. Если `isSupportCaptureIrisData` = `"false"` — не поддерживается.

---

## 7.10 Person and Credential Management

### 7.10.1 Introduction to the Function

Функция person and credential management — на основе персоны, для управления персонами, credentials (карты, отпечатки, изображения лиц, данные радужки), и расписаниями прав, контролирующими права персон на вход/выход в контролируемые зоны.

**Архитектура:**

```
Schedule Management of Access Point Permissions for Persons
                    ↓
Schedule Template No. (RightPlan)
                    ↓
              Person Management
        ↓         ↓         ↓         ↓
  Person ID   Person ID   Person ID   Person ID
 (EmployeeNo)(EmployeeNo)(EmployeeNo)(EmployeeNo)
    ↓            ↓           ↓           ↓
  Card       Fingerprint  Face Picture  Iris Data
Management   Management   Management   Management
```

Этот документ описывает потоки вызовов для person management и credential management (card, fingerprint, face picture, iris data management). Детали потока для permission schedule management — см. раздел **"Management of Permission Schedules for Persons and Access Points"**.

---

## 7.11 Person Management

### 7.11.1 Introduction to the Function

Управление персонами включает: поиск, применение, добавление, редактирование и удаление персон.

### 7.11.2 API Calling Flow

#### 7.11.2.1 Check Whether the Device Supports Person Management

Перед вызовом API убедитесь, что устройство поддерживает управление персонами.

> **Примечание:** Person ID (`EmployeeNo`) — уникальный идентификатор для управления персонами и credentials. После вызова `GET /ISAPI/AccessControl/capabilities`, через дочерние узлы `EmployeeNoInfo` (`employeeNo`, `characterType`, `isSupportCompress`), можно проверить максимальную длину строки и типы символов person ID, поддерживаемые устройством. Обычно устройства поддерживают до 32 байт и любой тип символов. Но для access controllers и distribution-типа access control devices — проверять через упомянутые дочерние узлы.

1. **Проверить:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportUserInfo` возвращён и `true`, поддерживается.
2. Поиск, применение, добавление, редактирование персон.
3. Если `isSupportUserInfo` = `false` — не поддерживается.

#### 7.11.2.2 Person Search

Функция поиска персон — для поиска числа персон и информации, добавленных на устройство.

> **Примечание:** значение узла `maxRecordNum`, возвращаемого при `GET /ISAPI/AccessControl/UserInfo/capabilities?format=json` — максимальное число персон, поддерживаемых устройством.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/UserInfo/capabilities?format=json` — если `supportFunction` содержит `"get"`, поддерживается.

2. **Поиск числа персон:** `GET /ISAPI/AccessControl/UserInfo/Count?format=json` — значение узла `userNumber` — число добавленных персон.

3. **Поиск информации о персонах:** `POST /ISAPI/AccessControl/UserInfo/Search?format=json` — постранично.

4. Если `supportFunction` не содержит `"get"` — не поддерживается.

#### 7.11.2.3 Person Applying

Информация о персоне может быть применена к устройству. Если персона уже добавлена — будет отредактирована; если нет — будет применена.

> **Примечание:** проверить наличие через узел `employeeNo`, возвращаемый после вызова API применения.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/UserInfo/capabilities?format=json` — если `supportFunction` содержит `"setUp"`, поддерживается.
2. **Применить:** `PUT /ISAPI/AccessControl/UserInfo/SetUp?format=json`
3. Если `supportFunction` не содержит `setUp` — не поддерживается.

#### 7.11.2.4 Person Adding

Персона может быть добавлена. Если уже добавлена — устройство вернёт ошибку; если нет — будет добавлена.

> **Примечание:** проверить через `employeeNo`.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/UserInfo/capabilities?format=json` — если `supportFunction` содержит `"post"`, поддерживается.
2. **Добавить:** `POST /ISAPI/AccessControl/UserInfo/Record?format=json`
3. Если `supportFunction` не содержит `"post"` — не поддерживается.

#### 7.11.2.5 Person Information Editing

Информация о персоне может быть отредактирована. Если добавлена — будет отредактирована; если нет — устройство вернёт ошибку.

> **Примечание:** проверить через `employeeNo`.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/UserInfo/capabilities?format=json` — если `supportFunction` содержит `"put"`, поддерживается.
2. **Редактировать:** `PUT /ISAPI/AccessControl/UserInfo/Modify?format=json`
3. Если `supportFunction` не содержит `"put"` — не поддерживается.

#### 7.11.2.6 Person Deleting

Персона может быть удалена. Устройство не вернёт ошибку, если персона для удаления не добавлена.

1. **Проверить поддержку:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportUserInfoDetailDelete` возвращён и `"true"`, поддерживается.

2. **Удалить персон:** `PUT /ISAPI/AccessControl/UserInfoDetail/Delete?format=json` — если успешно, устройство начало выполнение удаления, но это не означает, что персона уже удалена.

3. **Получить прогресс удаления:** `GET /ISAPI/AccessControl/UserInfoDetail/DeleteProcess` — повторно вызывать для получения прогресса.

4. Если `isSupportUserInfoDetailDelete` = `"false"` — не поддерживается.

> **Примечание:** при удалении персоны также удаляется информация о credentials (карта, отпечаток, фото лица, данные радужки), связанных через person ID.

---

## 7.12 Schedules Management of Persons' Access Permission

### 7.12.1 Introduction to the Function

Необходимо подключить door permission и schedule template access permission, связанный с каждой дверью, перед применением прав к персонам. Для применения прав к персонам см. поток вызова Person Management раздела Person and Credential Management. Конфигурация расписаний прав доступа персон обязательна, иначе связанные персоны не смогут получить доступ.

В каждый шаблон расписания можно добавить 1 еженедельное расписание и 4 группы праздничных дней. Приоритет праздничного расписания выше еженедельного. Еженедельное расписание настраивается по дню недели и 8 разным временным периодам в день. 16 праздничных расписаний можно добавить в группу праздничного расписания. Каждое праздничное расписание имеет начальный и конечный день, временной период одинаков в диапазоне праздника (можно добавить 8 временных периодов). Контроль доступа может следовать шаблону расписания для управления правами персон по времени.

### 7.12.2 API Calling Flow

#### 7.12.2.1 Schedule Template of Persons' Access Permission

**Calling Flow:**

1. **Проверить поддержку конфигурации шаблона расписания прав персоны:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportUserRightPlanTemplate` возвращён и `"true"`, устройство поддерживает конфигурацию шаблона расписания прав персоны (если поддерживает — также поддерживает конфигурацию еженедельного расписания прав персон).

2. **Конфигурация шаблона расписания прав персон:**
   `[GET/PUT] /ISAPI/AccessControl/UserRightPlanTemplate/<planTemplateID>?format=json`

3. Конфигурация шаблона расписания контроля прав доступа персон не поддерживается устройством *(если capability = false)*.

#### 7.12.2.2 Weekly Schedule of Persons' Access Permission

**Calling Flow:**

1. **Проверить поддержку конфигурации еженедельного расписания прав персон:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCardRightWeekPlanCfg` возвращён и `"true"`, устройство поддерживает конфигурацию еженедельного расписания прав персон.

2. **Конфигурация еженедельного расписания прав персон:**
   `[GET/PUT] /ISAPI/AccessControl/UserRightWeekPlanCfg/<weekPlanID>?format=json`

3. Конфигурация еженедельного расписания контроля прав доступа персон не поддерживается устройством.

#### 7.12.2.3 Holiday Groups of Persons' Access Permission

**Calling Flow:**

1. **Проверить поддержку конфигурации группы праздничных дней прав персоны:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportUserRightHolidayGroupCfg` возвращён и `"true"`, устройство поддерживает конфигурацию группы праздничных дней прав персоны (если поддерживает — также поддерживает конфигурацию праздничного расписания прав персон).

2. **Конфигурация группы праздничных дней прав персон:**
   `[GET/PUT] /ISAPI/AccessControl/UserRightHolidayGroupCfg/<holidayGroupID>?format=json`

3. Конфигурация групп праздничных дней контроля прав доступа персон не поддерживается устройством.

#### 7.12.2.4 Holiday Schedule of Persons' Access Permission

**Calling Flow:**

1. **Проверить поддержку конфигурации праздничного расписания прав персон:**
   `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportCardRightHolidayPlanCfg` возвращён и `"true"`, устройство поддерживает конфигурацию праздничного расписания прав персон.

2. **Конфигурация праздничного расписания прав персон:**
   `[GET/PUT] /ISAPI/AccessControl/UserRightHolidayPlanCfg/<holidayPlanID>?format=json`

3. Конфигурация праздничного расписания контроля прав доступа персон не поддерживается устройством.

---

## 7.13 Store and Search for Access Control Event

### 7.13.1 Introduction to the Function

Устройство поддерживает конфигурацию параметров хранения событий контроля доступа, поиск событий контроля доступа и поиск количества событий контроля доступа. Есть три режима хранения: удаление старых событий периодически, удаление старых событий по указанному времени и перезапись (overwriting).

Peripheral No. используется для указания конкретной периферии (детектор, сетевая камера, реле, звуковая сирена) при выполнении операций конфигурации параметров и обновления устройств.

### 7.13.2 API Calling Flow

#### 7.13.2.1 Configure Storage Parameters of Access Control Events

1. **Функциональная capability access control:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportEventStorageCfg` возвращён и `"true"`, устройство поддерживает конфигурацию параметров хранения событий контроля доступа.

2. **Capability конфигурации хранения событий:** `GET /ISAPI/AccessControl/AcsEvent/StorageCfg/capabilities?format=json`

3. **Получить и установить параметры хранения событий:** `GET|PUT /ISAPI/AccessControl/AcsEvent/StorageCfg?format=json`

#### 7.13.2.2 Search for Access Control Events

1. **Функциональная capability:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportAcsEvent` возвращён и `"true"`, устройство поддерживает поиск событий контроля доступа.

2. **Capability поиска событий:** `GET /ISAPI/AccessControl/AcsEvent/capabilities?format=json`

3. **Поиск событий:** `POST /ISAPI/AccessControl/AcsEvent?format=json`

#### 7.13.2.3 Get Total Number of Access Control Events

1. **Функциональная capability:** `GET /ISAPI/AccessControl/capabilities` — если узел `isSupportAcsEventTotalNum` возвращён и `"true"`, устройство поддерживает получение общего числа событий.

2. **Capability получения общего числа по конкретным условиям:** `GET /ISAPI/AccessControl/AcsEventTotalNum/capabilities?format=json`

3. **Получить общее число событий по конкретным условиям:** `POST /ISAPI/AccessControl/AcsEventTotalNum?format=json`

---

*Продолжение см. в файле `ISAPI_part3_section8_zone_alarm.md`.*
