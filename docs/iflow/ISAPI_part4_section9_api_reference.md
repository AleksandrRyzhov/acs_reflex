# ISAPI Value Series — Часть 4: Раздел 9. API Reference (компактный справочник)

> Продолжение `ISAPI_part3_section8_zone_alarm.md`.
>
> **Формат:** каждый эндпоинт — метод, URL, назначение, ключевые поля/capability-флаги. Полные XML/JSON-схемы с построчными комментариями см. в оригинальном PDF (`ISAPI_Controllers_Value Series.pdf`, раздел 9, стр. 110–230) — здесь приведена смысловая выжимка для быстрой навигации и работы ИИ-агентов.
>
> Общий синтаксис аннотаций (`ro`/`wo`/`req`/`opt`/`dep`/`enum`/`object` и т.д.) — см. `ISAPI_Controllers_Value_Series.md`, раздел 4.2.2.

---

## 9.1 Device Management (General)

### 9.1.1 Event Subscription Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/Event/notification/subscribeEventCap` | Получить capability подписки на alarm/event: поддерживаемые форматы (`xml`/`json`), heartbeat-интервал, `channelMode` (`all`/`list`), `eventMode` (`all`/`list`/`allAndChild`), список поддерживаемых `EventList` (типы событий, minorAlarm/minorException/minorOperation/minorEvent), `pictureURLType` (`binary`/`localURL`/`cloudStorageURL`/`multipart`), `qosLevel`, поддержка ANR (automatic network replenishment), `isSupportModifySubscribeEvent`, `isSupportUnSubscribeEvent` и др. |

**Основные типы событий (`eventType`)**, поддерживаемые подпиской: `ADAS`, `ANPR`, `AccessControllerEvent`, `VMD` (motion detection), `linedetection`, `fielddetection`, `facedetection`, `faceCapture`, `PeopleCounting`, `thermometry`, `IDCardInfoEvent`, `QRCodeEvent`, `CertificateCaptureEvent`, `humanBodyComparison`, `regionTargetNumberCounting` и десятки других (полный список — см. capability-ответ; каждое устройство поддерживает подмножество).

### 9.1.2 Online Upgrading Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/System/onlineUpgrade/status` | Прогресс онлайн-обновления устройства: `status` (`notUpgrade`/`upgrading`/`successful`/ошибки), `percent`, список статусов под-модулей `onlineUpdateDevInfoList` |
| GET | `/ISAPI/System/onlineUpgrade/status/task/<taskID>` | Прогресс конкретной задачи обновления (по `taskID` из `POST /onlineUpgrade/task`) |
| GET | `/ISAPI/System/onlineUpgrade/status/task?format=json` | Прогресс всех задач обновления одновременно |
| GET | `/ISAPI/System/onlineUpgrade/version?check=<check>` | Информация о новой версии; `check=true` — устройство опрашивает сервер, `check=false` — возвращает результат периодической проверки |

### 9.1.3 System Maintenance

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/Security/capabilities?username=<userName>&deviceIndex=<deviceIndex>` | Capability безопасности системы: макс. число пользователей, привязка IP/MAC, блокировка при неверном логине, версия шифрования (`securityVersion`), поддержка сброса пароля через email/телефон |
| GET | `/ISAPI/System/capabilities?type=<all>` | Общая системная capability устройства: reboot, factory reset, firmware update, network capability, security capability, peripheral upgrade, access control capability и др. |
| GET | `/ISAPI/System/DeviceLanguage` | Получить текущий язык устройства (список поддерживаемых языков — множество, напр. `SimChinese`, `English`, `Russian` и т.д.) |
| PUT | `/ISAPI/System/DeviceLanguage` | Установить язык устройства |
| GET | `/ISAPI/System/DeviceLanguage/capabilities` | Capability конфигурации языка |
| PUT | `/ISAPI/System/factoryReset?mode=<mode>&childDevID=<devIndex>&loginPassword=<loginPassword>&module=<module>` | Сброс устройства к заводским настройкам |
| GET | `/ISAPI/System/Network/capabilities` | Capability сетевого сервиса: wireless, PPPoE, NIC bonding, 802.1x, NTP, EZVIZ, EHome (ISUP) |
| PUT | `/ISAPI/System/reboot?childDevID=<devIndex>&module=<module>&loginPassword=<loginPassword>` | Перезагрузка устройства/модуля/под-устройства |

### 9.1.4 Upgrade Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/System/AcsUpdate/capabilities` | Capability обновления периферийных модулей: типы периферии (`cardReader`, `FPModule`, `securityModule`, `detector`, `transmitter`, `remoteCtrl`, `electricLock` и десятки др.), диапазоны их номеров |
| GET | `/ISAPI/System/upgradeStatus?type=<type>&childDevID=<childDevID>&id=<id>` | Статус и прогресс обновления устройства/периферии: `upgrading` (bool), `percent`, `reboot`, `upgradeStage` |

### 9.1.5 Time Management

| Метод | URL | Назначение |
|---|---|---|
| GET / PUT | `/ISAPI/System/time` | Параметры синхронизации времени: `timeMode` (`NTP`/`manual`/`satellite`/`platform`/`NONE`/`GB28181`/`PTP`), `localTime`, `timeZone`, `satelliteInterval`, `isSummerTime`, `platformType`, `platformNo` |
| GET | `/ISAPI/System/time/capabilities` | Capability управления временем: поддерживаемые `timeMode`, IANA/Windows timezone списки, поддержка исторической синхронизации, фильтрации времени, формата отображения |
| PUT | `/ISAPI/System/time/ntpServers` | Установить параметры всех NTP-серверов (массив `NTPServerList`) |
| GET | `/ISAPI/System/time/ntpServers` | Получить параметры конкретного NTP-сервера |
| PUT / GET | `/ISAPI/System/time/ntpServers/<NTPServerID>` | Установить/получить параметры одного NTP-сервера: `addressingFormatType` (`ipaddress`/`hostname`), `hostName`/`ipAddress`/`ipv6Address`, `portNo`, `synchronizeInterval`, `enabled` |
| GET | `/ISAPI/System/time/ntpServers/capabilities` | Capability параметров NTP-сервера |

### 9.2 Network Configuration

#### 9.2.1 HTTP Listening Management

| Метод | URL | Назначение |
|---|---|---|
| DELETE | `/ISAPI/Event/notification/httpHosts` | Удалить всех receiving servers (listening hosts) |
| PUT | `/ISAPI/Event/notification/httpHosts/<hostID>` | Установить параметры одного listening host: `id`, `url`, `protocolType` (`HTTP`/`HTTPS`/`EHome`), `parameterFormatType` (`JSON`/`XML`), `addressingFormatType`, `hostName`/`ipAddress`/`ipv6Address`, `portNo`, `userName`/`password`, `httpAuthenticationMethod` (`MD5digest`/`none`/`base64`), `ANPR` (тип загружаемых картинок), `uploadImagesDataType` (`URL`/`binary`), `httpBroken` (ANR), `SubscribeEvent` (heartbeat, eventMode, EventList), `PackingSpaceRecognition`, `netWork`, `method`, `contentType`, `eventTemplateID`, `customTriggersEnabled`, `checkResponseEnabled` |
| GET | `/ISAPI/Event/notification/httpHosts/<hostID>` | Получить параметры одного listening host |
| GET | `/ISAPI/Event/notification/httpHosts/capabilities?type=<type>` | Capability listening hosts: число хостов, длина URL, поддерживаемые протоколы/форматы/адресация, `SubscribeEventCap` |
| PUT | `/ISAPI/Event/notification/httpHosts` | Установить параметры всех listening hosts (массив `HttpHostNotificationList`) |
| GET | `/ISAPI/Event/notification/httpHosts` | Получить параметры всех listening hosts |

---

## 9.3 Access Control (General)

### 9.3.1 Access Control Event Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/AccessControl/AcsEvent/capabilities?format=json` | Capability поиска событий контроля доступа: условия поиска (`searchID`, `major`/`minorAlarm`/`minorException`/`minorOperation`/`minorEvent` типы, временной диапазон, `cardNo`, `employeeNoString`), состав возвращаемых полей `InfoList` |
| GET | `/ISAPI/AccessControl/AcsEvent/StorageCfg/capabilities?format=json` | Capability конфигурации хранения событий: режим (`regular`/`time`/`cycle`), `checkTime`, `period` |
| GET | `/ISAPI/AccessControl/AcsEvent/StorageCfg?format=json` | Получить параметры хранения событий |
| PUT | `/ISAPI/AccessControl/AcsEvent/StorageCfg?format=json` | Установить параметры хранения событий |
| POST | `/ISAPI/AccessControl/AcsEvent?format=json` | **Поиск событий контроля доступа.** Запрос: `searchID`, `searchResultPosition`, `maxResults`, `major`/`minor` типы, `startTime`/`endTime`, `cardNo`, `name`, `employeeNoString`, `timeReverseOrder`, `isAbnomalTemperature`, `picEnable` и др. Ответ: `InfoList[]` — большой набор полей на событие: `major`/`minor`, `time`, `cardNo`, `cardType`, `doorNo`, `employeeNoString`, `currentVerifyMode`, `currTemperature`, `pictureURL`, `attendanceStatus`, `HealthInfo` (QR-код здоровья, для COVID-сценариев), `RecordInfo` (playback URL) и т.д. |
| GET | `/ISAPI/AccessControl/AcsEventTotalNum/capabilities?format=json` | Capability получения общего числа событий по условиям |
| GET | `/ISAPI/AccessControl/ClearEventCardLinkageCfg/capabilities?format=json` | Capability очистки параметров event-card linkage |
| PUT | `/ISAPI/AccessControl/ClearEventCardLinkageCfg?format=json` | Очистить конфигурацию event-card linkage |
| GET | `/ISAPI/AccessControl/DeployInfo` | Получить информацию о постановке на охрану (arming): список `DeployList` с `deployNo`, `deployType`, `protocolType`, `ipAddr`, `port`, `eventType` |
| GET | `/ISAPI/AccessControl/DeployInfo/capabilities` | Capability информации о arming |
| PUT | `/ISAPI/AccessControl/EventCardLinkageCfg/<ACEID>?format=json` | **Установить параметры event-card linkage.** Ключевые поля: `proMode` (`event`/`card`/`mac`/`employee`), `EventLinkageInfo` (`mainEventType`, `subEventType`), `CardNoLinkageInfo`, `MacAddrLinkageInfo`, `EmployeeInfo`, `eventSourceID`, `alarmout[]`, `ReaderAlarmout[]`, `openDoor[]`/`closeDoor[]`/`alwaysOpen[]`/`alwaysClose[]`, `mainDevBuzzer`, `capturePic`, `recordVideo`, `audioDisplayMode`, `duration` |
| GET | `/ISAPI/AccessControl/EventCardLinkageCfg/<ACEID>?format=json&filterValidFloor=<filterValidFloor>` | Получить параметры конфигурации event-card linkage |
| GET | `/ISAPI/AccessControl/EventCardLinkageCfg/capabilities?format=json` | Capability конфигурации event-card linkage |
| GET | `/ISAPI/AccessControl/EventCardNoList/capabilities?format=json` | Capability списка ID event-card linkage |
| GET | `/ISAPI/AccessControl/EventCardNoList?format=json` | Список сконфигурированных ID event-card linkage |
| GET | `/ISAPI/AccessControl/EventOptimizationCfg/capabilities?format=json` | Capability оптимизации событий (`enable`, `isCombinedLinkageEvents`) |
| PUT / GET | `/ISAPI/AccessControl/EventOptimizationCfg?format=json` | Установить/получить параметры оптимизации событий |

### 9.3.2 Access Point Status Schedule

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/AccessControl/ClearPlansCfg/capabilities?format=json` | Capability очистки конфигурации расписаний контроля доступа (недельные/праздничные расписания для door status, card reader, user right) |
| PUT | `/ISAPI/AccessControl/ClearPlansCfg?format=json` | Очистить конфигурацию расписаний (флаги: `doorStatusWeekPlan`, `cardReaderWeekPlan`, `userRightWeekPlan`, `doorStatusHolidayPlan`, `cardReaderHolidayPlan`, `userRightHolidayPlan`, `doorStatusHolidayGroup`, `cardReaderHolidayGroup`, `userRightHolidayGroup`, `doorStatusTemplate`, `cardReaderTemplate`, `userRightTemplate`) |
| PUT / GET | `/ISAPI/AccessControl/DoorStatusHolidayGroupCfg/<holidayGroupID>?format=json` | Настроить/получить группу праздничных дней door status: `enable`, `groupName`, `holidayPlanNo` |
| GET | `/ISAPI/AccessControl/DoorStatusHolidayGroupCfg/capabilities?format=json` | Capability группы праздничных дней door status |
| GET / PUT | `/ISAPI/AccessControl/DoorStatusHolidayPlanCfg/<holidayPlanID>?format=json` | Получить/установить праздничное расписание door status: `enable`, `beginDate`/`endDate`, `HolidayPlanCfg[]` (id, enable, `doorStatus` = `remainOpen`/`remainClosed`/`normal`/`sleep`/`invalid`/`induction`/`barrierFree`, `TimeSegment` begin/end) |
| GET | `/ISAPI/AccessControl/DoorStatusHolidayPlanCfg/capabilities?format=json` | Capability праздничного расписания door status |
| GET / PUT | `/ISAPI/AccessControl/DoorStatusPlan/<doorID>?format=json` | Получить/установить расписание управления дверью: `templateNo` (0 = отменить связку) |
| GET | `/ISAPI/AccessControl/DoorStatusPlan/capabilities?format=json` | Capability расписания door status |
| PUT / GET | `/ISAPI/AccessControl/DoorStatusPlanTemplate/<planTemplateID>?format=json` | Настроить/получить шаблон расписания door status: `enable`, `templateName`, `weekPlanNo`, `holidayGroupNo`, (только GET) `doorNoList`, `doorNameList`, `regionNodeNameList` |
| GET | `/ISAPI/AccessControl/DoorStatusPlanTemplate/capabilities?format=json` | Capability шаблона расписания door status |
| GET | `/ISAPI/AccessControl/DoorStatusWeekPlanCfg/<weekPlanID>?format=json` | Получить еженедельное расписание door status: `enable`, `WeekPlanCfg[]` (week, id, enable, `doorStatus`, TimeSegment) |
| GET | `/ISAPI/AccessControl/DoorStatusWeekPlanCfg/capabilities?format=json` | Capability еженедельного расписания door status |

### 9.3.3 Access Control Device Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/AccessControl/AcsCfg/capabilities?format=json` | **Обширная capability конфигурации контроллера доступа:** `RS485Backup`, `showCapPic`, `showUserInfo`, `voicePrompt`, `uploadCapPic`, `saveCapPic`, `inputCardNo`, `enableWifiDetect`, `enable3G4G`/`enable5G`, `protocol` (`Private`/`OSDP`), `enableCaptureCertificate`, `showPicture`/`showEmployeeNo`/`showName`/`showPhoneNo`, `desensitiseEmployeeNo`/`desensitiseName`/`desensitisePhoneNo`, `thermalEnabled`/`thermalMode`/`thermalPictureEnabled`/`highestThermalThreshold`/`lowestThermalThreshold`/`thermalDoorEnabled`/`thermalUnit`/`thermalCompensation`, `QRCodeEnabled`, `remoteCheckDoorEnabled`/`checkChannelType`/`remoteCheckTimeout`/`remoteCheckVerifyMode`, `uploadVerificationPic`/`saveVerificationPic`/`saveFacePic`, `combinationAuthenticationTimeout`/`combinationAuthenticationLimitOrder`, `passwordEnabled`, `buzzerEnabled`, `faceDuplicateCheckEnabled`, `localControllerBackupMode` и др. |
| GET | `/ISAPI/AccessControl/AcsCfg?format=json` | Получить конфигурацию контроллера доступа (те же поля значениями) |
| GET | `/ISAPI/AccessControl/AcsWorkStatus/capabilities?format=json` | Capability рабочего статуса: `doorLockStatus` (0=normally close,1=normally open,2=short-circuit,3=broken-circuit,4=exception), `doorStatus` (1=sleep,2=remain unlocked,3=remain locked,4=normal), `magneticStatus`, `batteryVoltage`/`batteryLowVoltage`, `powerSupplyStatus`, `hostAntiDismantleStatus`, `cardReaderOnlineStatus`, `cardReaderVerifyMode`, `netStatus`, `ezvizStatus` |
| GET | `/ISAPI/AccessControl/AcsWorkStatus?format=json` | **Текущий рабочий статус контроллера доступа** — массивы значений по всем дверям/замкам/магнитным контактам/считывателям, напряжение батареи, статус питания, статус тампера, статус сети |

### 9.3.4 Access Control Module Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/AccessControl/Door/param/<doorID>/capabilities` | Capability параметров двери: `doorNo`, `doorName`, `magneticType`/`openButtonType` (`alwaysClose`/`alwaysOpen`), `openDuration`, `disabledOpenDuration`, `magneticAlarmTimeout`, `enableDoorLock`, `enableLeaderCard`/`leaderCardMode`/`leaderCardOpenDuration`, `stressPassword`/`superPassword`/`unlockPassword`, `useLocalController`/`localControllerID`/`localControllerDoorNumber`/`localControllerStatus`, `lockInputCheck`/`lockInputType`, `doorTerminalMode`, `openButton`, `ladderControlDelayTime`, `Leader` (continuous verification), `verificationPassOpenDoor`, `relayReverseEnabled`, `preCloseDoorEnabled`/`preCloseDoorTime`, `passingDetectEnabled`, `doorNotClosedAlarmEnabled`/`Text`, `closeDoorMode` |
| PUT | `/ISAPI/AccessControl/Door/param/<doorID>` | **Установить параметры двери/этажа** (те же поля, что выше — writable подмножество) |
| GET | `/ISAPI/AccessControl/Door/param/<doorID>` | Получить параметры конкретной двери |

### 9.3.5 Authentication Schedule Management

| Метод | URL | Назначение |
|---|---|---|
| PUT / GET | `/ISAPI/AccessControl/CardReaderPlan/<cardReaderID>?format=json` | Установить/получить расписание управления режимом аутентификации считывателя карт: `templateNo` (0 = отменить связку) |
| GET | `/ISAPI/AccessControl/CardReaderPlan/capabilities?format=json` | Capability расписания режима аутентификации: `cardReaderNo`, `templateNo` (включая спец. значения `65535`/`65534`/`65533`), `verifyMode` — огромный список режимов аутентификации: `cardAndPw`, `card`, `cardOrPw`, `fp`, `fpAndPw`, `fpOrCard`, `fpAndCard`, `faceOrFpOrCardOrPw`, `faceAndFp`, `face`, `employeeNoAndPw`, `iris`, `faceOrFpOrCardOrPwOrIris` и десятки комбинаций |
| GET / PUT | `/ISAPI/AccessControl/VerifyHolidayGroupCfg/<holidayGroupID>?format=json` | Группа праздничных дней режима аутентификации считывателя: `enable`, `groupName`, `holidayPlanNo` |
| GET | `/ISAPI/AccessControl/VerifyHolidayGroupCfg/capabilities?format=json` | Capability группы праздничных дней |
| GET / PUT | `/ISAPI/AccessControl/VerifyHolidayPlanCfg/<holidayPlanID>?format=json` | Праздничное расписание режима аутентификации: `HolidayPlanCfg[]` (id, enable, `verifyMode`, TimeSegment) |
| GET | `/ISAPI/AccessControl/VerifyHolidayPlanCfg/capabilities?format=json` | Capability праздничного расписания режима аутентификации |
| GET / PUT | `/ISAPI/AccessControl/VerifyPlanTemplate/<planTemplateID>?format=json` | Шаблон расписания режима аутентификации: `enable`, `templateName`, `weekPlanNo`, `holidayGroupNo` |
| GET | `/ISAPI/AccessControl/VerifyPlanTemplate/capabilities?format=json` | Capability шаблона |
| GET / PUT | `/ISAPI/AccessControl/VerifyWeekPlanCfg/<weekPlanID>?format=json` | Еженедельное расписание режима аутентификации: `WeekPlanCfg[]` (week, id, enable, verifyMode, TimeSegment) |
| GET | `/ISAPI/AccessControl/VerifyWeekPlanCfg/capabilities?format=json` | Capability еженедельного расписания |

### 9.3.6 Credential Recognition Module Management

| Метод | URL | Назначение |
|---|---|---|
| PUT / GET | `/ISAPI/AccessControl/CardReaderCfg/<cardReaderID>?format=json` | **Обширная конфигурация считывателя карт:** `enable`, `okLedPolarity`/`errorLedPolarity`/`buzzerPolarity`, `swipeInterval`, `pressTimeout`, `enableFailAlarm`/`maxReadCardFailNum`, `enableTamperCheck`, `offlineCheckTime`, `fingerPrintCheckLevel`, `useLocalController`/`localControllerID`/`localControllerReaderID`/`cardReaderChannel`, `fingerPrintImageQuality`/`fingerPrintContrastTimeOut`/`fingerPrintRecogizeInterval`/`fingerPrintMatchFastMode`/`fingerPrintModuleSensitive`, `faceMatchThresholdN`/`faceMatchThreshold1`, `cardReaderFunction[]` (`fingerPrint`/`face`/`fingerVein`/`iris`/`card`), `livingBodyDetect`, `buzzerTime`, `faceMatch1SecurityLevel`/`faceMatchNSecurityLevel`, `envirMode`, `liveDetLevelSet`/`liveDetThreshold`/`liveDetAntiAttackCntLimit`, `defaultVerifyMode`, `showMode`, `enableScreenOff`/`screenOffTimeout` |
| GET | `/ISAPI/AccessControl/CardReaderCfg/capabilities?format=json&cardReaderID=<cardReaderID>` | Capability конфигурации считывателя карт |
| GET | `/ISAPI/AccessControl/Configuration/NFCCfg/capabilities?format=json` | Capability включения NFC |
| GET / PUT | `/ISAPI/AccessControl/Configuration/NFCCfg?format=json` | Получить/установить параметры NFC (`enable`) |
| GET | `/ISAPI/AccessControl/Configuration/RFCardCfg/capabilities?format=json` | Capability распознавания RF-карт: `cardType[]` (`EMCard`/`M1Card`/`CPUCard`/`IDCard`/`DesfireCard`/`FelicaCard`), `enabled` |
| GET / PUT | `/ISAPI/AccessControl/Configuration/RFCardCfg?format=json` | Получить/установить параметры распознавания RF-карт (массив по типам карт) |
| PUT / GET | `/ISAPI/AccessControl/M1CardEncryptCfg` | Параметры шифрования M1-карты: `enable`, `sectionID` (только один сектор за раз) |
| GET | `/ISAPI/AccessControl/M1CardEncryptCfg/capabilities` | Capability шифрования M1-карты |

### 9.3.7 Permission Schedules for Persons and Access Points

| Метод | URL | Назначение |
|---|---|---|
| PUT / GET | `/ISAPI/AccessControl/UserRightHolidayGroupCfg/<holidayGroupID>?format=json` | Группа праздничных дней прав доступа: `enable`, `groupName`, `holidayPlanNo`, опционально `operateType` (`byTerminal`/`byOrg`/`byTerminalOrg`), `terminalNoList[]`, `orgNoList[]` |
| GET | `/ISAPI/AccessControl/UserRightHolidayGroupCfg/capabilities?format=json` | Capability группы праздничных дней прав доступа |
| PUT / GET | `/ISAPI/AccessControl/UserRightHolidayPlanCfg/<holidayPlanID>?format=json` | Праздничное расписание прав доступа: `HolidayPlanCfg[]` (id, enable, TimeSegment, `authenticationTimesEnabled`/`authenticationTimes`) |
| GET | `/ISAPI/AccessControl/UserRightHolidayPlanCfg/capabilities?format=json` | Capability праздничного расписания прав доступа |
| GET / PUT | `/ISAPI/AccessControl/UserRightPlanTemplate/<planTemplateID>?format=json` | Шаблон расписания прав доступа: `enable`, `templateName`, `weekPlanNo`, `holidayGroupNo` |
| GET | `/ISAPI/AccessControl/UserRightPlanTemplate/capabilities?format=json` | Capability шаблона |
| GET / PUT | `/ISAPI/AccessControl/UserRightWeekPlanCfg/<weekPlanID>?format=json` | Еженедельное расписание прав доступа: `WeekPlanCfg[]` (week, id, enable, TimeSegment, authenticationTimes) |
| GET | `/ISAPI/AccessControl/UserRightWeekPlanCfg/capabilities?format=json` | Capability еженедельного расписания прав доступа |

### 9.3.8–9.3.9 Person and Credential Synchronized Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/AccessControl/UserInfoDetail/Delete/capabilities?format=json` | Capability удаления полной информации о персоне (карты, отпечатки, лица) и прав: `mode` (`all`/`byEmployeeNo`), `EmployeeNoList` |
| PUT | `/ISAPI/AccessControl/UserInfoDetail/Delete?format=json` | Удалить информацию о персоне и правах |
| GET | `/ISAPI/AccessControl/UserInfoDetail/DeleteProcess?format=json` | Статус удаления: `status` (`processing` и др.), `percent` |

### 9.3.10 Door Status Control

| Метод | URL | Назначение |
|---|---|---|
| PUT | `/ISAPI/AccessControl/RemoteControl/door/<doorID>` | **Удалённое управление дверью/лифтом.** `doorID`: `65535` = все двери. `cmd`: `open`/`close`/`alwaysOpen`/`alwaysClose`/`visitorCallLadder`/`householdCallLadder`. Доп. поля: `password`, `employeeNo`, `channelNo`, `controlType`, `personnelChannelGroupInfoList`, `callNumberList`, `callElevatorType`, `throughDoorID` |
| GET | `/ISAPI/AccessControl/RemoteControl/door/capabilities` | Capability удалённого управления дверью |

---

## 9.4 Security Control Device (General)

### 9.4.1 Registration Mode Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/SecurityCP/Configuration/registerMode/capabilities?format=json` | Capability режима регистрации периферии: `mode` (`enter`/`exit`), адреса приёма для детекторов/сирен/ретрансляторов/выходных модулей/клавиатур/пультов, `exDevType`, `detectorType`, `recvSupportTypeList` |
| GET / PUT | `/ISAPI/SecurityCP/Configuration/registerMode?format=json` | Получить/установить параметры режима регистрации: `mode`, `wirelessRecvAddress`, `exDevType`, `keypadAddress`, `detectorType`, `exDevSeq`, `recvType`/`recvID` |

### 9.4.2 FindMe Detection

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/SecurityCP/Configuration/findme/capabilities?format=json` | Capability функции Find Me: `operation` (`start`/`stop`), список типов, поддерживающих определение уровня сигнала (`cardReader`/`keyPad`/`siren`/`zone`/`outputModule`/`repeater`/`transmitter`/`extensionModule`) |

---

## 9.5 Zone Alarm

### 9.5.1 Alarm System Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/SecurityCP/capabilities?format=json` | **Общая capability security control panel:** число разделов/зон/реле/сирен/пользователей (admin/installer/operator), число ARC (alarm receiving centers), число телефонов, output modules, карт, клавиатур, считывателей, поддерживаемые модели детекторов/сирен/клавиатур/считывателей/пультов/ретрансляторов/output modules, поддержка log search, local users, configuration/control/status API, pace test, standard config, pircam capture, one-key alarm |
| GET | `/ISAPI/SecurityCP/Configuration/capabilities?format=json` | Capability конфигурации панели: поддержка управления output (`isSptOutput`/`isSptSingleOutput`), register mode, report center config, alarm output config, control alarm channel, signal strength detection, FindMe detector |

### 9.5.2 Signal Strength Test

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/SecurityCP/Configuration/signalStrengthDetection/currentAsyn?format=json` | Текущая сила сигнала в асинхронном режиме: `status` (`processing`/`success`/`failed`), `signal` |
| GET | `/ISAPI/SecurityCP/Configuration/signalStrengthDetection/mode/capabilities?format=json` | Capability конфигурации определения силы сигнала (для детектора, связанного с зоной) |
| PUT | `/ISAPI/SecurityCP/Configuration/signalStrengthDetection/mode?format=json` | Остановить определение силы сигнала в асинхронном режиме: `mode` (`enter`/`exit`), `exDevType`, `id` |

---

## 9.6 Relay Control

### 9.6.1 Relay Management

| Метод | URL | Назначение |
|---|---|---|
| GET | `/ISAPI/SecurityCP/Configuration/outputs/<outputID>?format=json` | **Получить параметры конкретного реле.** Ключевые поля: `id`, `name`, `related`, `outputModuleNo`/`channelNo`, `linkage` (`alarm`/`arming`/`disarming`/`manualCtrl`/`system`), `minorType[]` (типы тревог для линковки), `subSystem[]` (разделы), `LinkageList[]`, `durationConstOutputEnable`, `systemEvent`, `duration`, `linkageMode` (`normalOpen`/`normalClose`), `moduleType`, `scenarioType[]` (`alarm`/`schedule`/`arm`/`disarm`/`clearAlarm`/`fault`/`manual`), `alarmCfg` (тип тревоги, режим реле `pulse`/`latch`, associated zones, alarm logic `and`/`or`, linked camera channels), `scheduleCfg[]`, `armCfg`/`disarmCfg`/`clearAlarmCfg`/`faultCfg`/`manualCfg`, `OriginalStatus`, `address`/`linkageAddress`/`moduleChannel`, `alarmLine[]`, `followModeEnabled`, `accessModuleType`, `relayAttrib` (`wired`/`wireless`) |
| GET | `/ISAPI/SecurityCP/Configuration/outputs/capabilities?format=json&outputID=<outputID>` | Capability параметров реле: диапазон `id` (0–95), длина `name` (1–64), опции `OriginalStatus` |
| GET | `/ISAPI/SecurityCP/Configuration/outputs?format=json` | **Получить параметры всех реле** (массив `List[]` с объектами `Output`, структура идентична одиночному запросу) |

---

## Общие замечания по разделу 9

- Почти все GET-запросы capability (`/capabilities`) возвращают допустимые диапазоны (`@min`/`@max`), перечисления (`@opt`) и признаки поддержки функций (`isSupportXxx: true/false`) — **всегда проверяйте capability перед вызовом соответствующего конфигурационного метода**, так как разные модели контроллеров Value Series (DS-K2300WGX-WB/WE, DS-K2300WX-WB/WE, DS-K2801/2802/2804/2811/2812/2814) поддерживают разные подмножества функций.
- Ответы об ошибках имеют единый формат `ResponseStatus` (XML) или объект с `statusCode`/`statusString`/`subStatusCode`/`errorCode`/`errorMsg` (JSON) — см. раздел 4.2.6 основного файла.
- Для запросов с `format=json` в URL всегда используется JSON; без этого параметра — обычно XML (см. раздел 4.2.1 основного файла).
- Множество методов дублируются в двух вариантах — XML (без `?format=json`) и JSON (`?format=json`) — семантика идентична, отличается только формат сериализации.

---

*Продолжение — см. `ISAPI_part5_section10_video_guidance.md` (финальный раздел How-To Video Guidance).*
