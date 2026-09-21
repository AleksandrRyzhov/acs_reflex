# Intelligent Security API (ISAPI) — Developer Guide
## Value Series Controllers

> Источник: `ISAPI_Controllers_Value Series.pdf` (231 стр.)
> Конвертировано в Markdown для удобства работы AI-агентов.

---

## 1. Reading Guide

| Раздел | Описание |
|---|---|
| Overview | Обзор ISAPI, применимые продукты, термины и определения, сокращения, история обновлений |
| ISAPI Framework | Обзор фреймворка ISAPI и базовых функций |
| Quick Start Guide | Процесс программирования базовых функций: аутентификация, разбор сообщений, live view в реальном времени, playback, загрузка событий |
| API Reference | Программирование согласно определениям API |
| How-To Video Guidance | Видео-инструкции по интеграции |

---

## 2. Overview

### 2.1 Введение

Intelligent Security API (ISAPI) — протокол прикладного уровня на основе HTTP, использующий архитектуру REST для взаимодействия между устройствами безопасности (камеры, DVR, NVR и др.) и платформой/клиентским ПО.

С момента создания в 2013 году ISAPI включает более 11 000 API для различных функций: управление устройствами, распознавание транспорта, управление парковками, интеллектуальные приложения распознавания лиц, управление СКУД (access control), управление допросами, управление записями. Применяется в сферах: транспорт, пожарная безопасность, образование, охрана.

При интеграции устройств через ISAPI устройство выступает в роли **сервера**, слушающего фиксированный порт, а приложение пользователя — в роли **клиента**, активно логинящегося на устройство для связи. Устройство должно иметь фиксированный IP-адрес, а запросы клиента должны доходить до сервера.

### 2.1.1 Сценарий применения

Два варианта топологии:
1. **Client ↔ Device**: клиент напрямую обращается к устройству по ISAPI (HTTP/HTTPS).
2. **Client ↔ Server ↔ Device**: клиент обращается к серверу, сервер — к устройству по ISAPI (HTTP/HTTPS).

### 2.1.2 Уровни сетевой модели

ISAPI — протокол прикладного уровня на основе HTTP, наследует все спецификации HTTP.

Часто используемые протоколы совместно с ISAPI:
- **SADP** (Search Active Device Protocol) — на основе multicast, для обнаружения и активации устройств
- **RTSP** (Real-Time Streaming Protocol) — на основе TCP/UDP, для live view и воспроизведения видео

| Уровень | Device Discovery | Signaling Interaction | Media Stream |
|---|---|---|---|
| Application Layer | SADP | ISAPI (HTTP) | RTSP/RTP |
| Transport Layer | MCAST | TCP | TCP/UDP |
| Network Layer | IP | IP | IP |
| Network Interface | Hardware Drive Interface | | |

### 2.2 Product Scope (область применимости)

**Controllers — Value Series:**
DS-K2300WGX-WB, DS-K2300WGX-WE, DS-K2300WX-WB, DS-K2300WX-WE, DS-K2801, DS-K2802, DS-K2804, DS-K2811, DS-K2812, DS-K2814

### 2.3 Термины и определения

- **2.3.2 Arming (постановка на охрану)** — клиент устанавливает соединение с устройством, чтобы события могли загружаться клиенту через это соединение. Клиент может подписаться на определённые типы событий, иначе устройство загружает все типы.
- **2.3.3 Event (событие)** — информация, загружаемая устройством в реальном времени для немедленного реагирования клиента/платформы. Если устройство офлайн — событие кэшируется и загружается после восстановления связи.
- **2.3.4 Listen (прослушивание)** — после запуска сервиса прослушивания на платформе, при возникновении события информация отправляется на порт прослушивания платформы по IP и номеру порта, затем соединение закрывается.
- **2.3.5 Listening Host (хост прослушивания)** — сервис прослушивания, включаемый для приёма информации о событиях от устройств.
- **2.3.10 Credential Type (тип учётных данных)** — данные для распознавания конкретных лиц: карты, отпечатки пальцев, изображения лиц, связанные с конкретными лицами. При обнаружении credential устройство распознаёт человека через алгоритм сравнения.
- **2.3.11 Person Type (тип персоны)** — лица делятся на: обычные лица (постоянный доступ), посетители (временный доступ), лица из чёрного списка (доступ запрещён).
- **2.3.14 Person-Based Access Control** — person ID — уникальный идентификатор для управления персонами; карта, отпечаток пальца, фото лица — это credentials персоны, связанные через person ID. Права доступа также связаны через person ID.
- **2.3.15 Access Permission** — пользователи задают, какая персона может открывать какие двери в какое время.

### 2.4 Symbols and Acronyms

| Сокращение | Расшифровка |
|---|---|
| ISAPI | Intelligent Security API |
| ISUP | Intelligent Security Uplink Protocol |
| HTTP | Hypertext Transfer Protocol |
| ACS | Access Control System — система контроля доступа: считыватели карт, контроллеры доступа, электрозамки, кнопки выхода, карты, ПО |

### 2.5 Update History

Нет записей об обновлениях.

---

## 3. ISAPI Framework

### 3.1 Overview

**Архитектура фреймворка ISAPI (4 уровня):**

1. **Application** (Приложение):
   - Activation (HTTP)
   - Security: Authentication, User Permission, Stream Encryption, Information Encryption
   - Video Streaming (RTSP): Audio and Video, Metadata
   - Signaling (HTTP)
   - Event (HTTP): Arming, Subscription, Listening

2. **Carrier** (Транспорт):
   - URL
   - Message Format: XML, JSON, Binary Data, Form (multipart/form-data)

3. **Standard** (Стандарты):
   - ISAPI Standard: Annotation, Capability, Time Format, Error Code, Character Set
   - Reference Standard: HTTP/1.1 (RFC 2616), RTSP/1.0 (RFC 2326), Digest Authentication (RFC 2617)

**Примечания:**
- ISAPI в целом означает протокол связи на основе стандарта HTTP. Так как ISAPI обычно используется вместе с RTSP, стандарт RTSP включён в систему ISAPI.
- Схема метаданных для передачи дополнительной информации потока расширена на основе стандарта RTSP для одновременной передачи видеопотока и структурированной интеллектуальной информации потока. Совместима со стандартом RTSP.

### 3.2 Activation

Цель активации — обеспечить установку пользователем пароля устройства, соответствующего требованиям безопасности. После активации доступны связанные функции.

Веб-приложение устройства поддерживает активацию через ISAPI. При входе IP-адреса устройства в браузере можно активировать устройство согласно инструкции.

**Определения операций:**
- `bytesToHexstring` — конвертирует массив байтов (длина N) в hex-строку (длина 2N). Пример: `127,10,23 → 7f0a17`
- `hexStringToBytes` — конвертирует hex-строку (длина 2N) в массив байтов (длина N). Пример: `7f0a17 → 127,10,23`

**Процесс активации (RSA + AES):**

1. Клиент генерирует пару публичного/приватного ключа (1024 бита), получает 128-байтовый модуль публичного ключа. Если длина больше 128 — удаляется ведущий 0.
2. Клиент конвертирует модуль публичного ключа в 256-байтовую строку через `bytesToHexstring`, кодирует Base64 и отправляет устройству в XML-сообщении:
   `POST /ISAPI/Security/challenge`
3. Устройство разбирает запрос, получает 256-байтовую строку (декодированную из Base64), конвертирует в 128-байтовый модуль через `hexStringToBytes`. Полный публичный ключ = модуль + публичная экспонента (по умолчанию `010001`).
4. Устройство генерирует 32-байтовую hex-строку случайных данных, шифрует её приватным ключом через RSA API, конвертирует в строку через `bytesToHexstring`, кодирует Base64, отправляет клиенту.
5. Клиент декодирует строку от устройства (Base64), конвертирует через `hexStringToBytes` для получения зашифрованных данных, расшифровывает приватным ключом через RSA — получает 32-байтовую hex-строку случайных данных, конвертирует через `hexStringToBytes` в 16-байтовый AES-ключ. Затем AES-ключом шифрует строку "первые 16 символов случайной строки + реальный пароль" по алгоритму **AES128 ECB mode** (с zero-padding), получает шифротекст, конвертирует через `bytesToHexstring`, кодирует Base64, отправляет устройству в XML-сообщении:
   `PUT /ISAPI/System/activate`

   **Примечание:** если первые 16 символов случайной строки — `aaaabbbbccccdddd`, а реальный пароль — `Abc12345`, то данные перед шифрованием — `aaaabbbbccccddddAbc12345`. Это гарантирует использование случайной строки как ключа для шифрования.

6. Устройство декодирует строку Base64, конвертирует через `hexStringToBytes` для получения шифротекста, расшифровывает AES-ключом по AES128 ECB, получает реальный пароль удалением первых 16 символов.
7. Устройство проверяет пароль и возвращает результат активации.

**Примечания:**
- Статус активации можно получить через `GET /SDK/activateStatus` (без аутентификации).
- Устройства также поддерживают активацию через **SADP** — не требуется знать IP-адрес устройства, но устройство и приложение с SADP должны быть в одной сети. SADP также поддерживает обнаружение устройств в LAN, смену пароля. Предоставляется **HCSadpSDK** для интеграции SADP (developer guide, plug-in, sample demo).

### 3.3 Security Mechanism

#### 3.3.1 Authentication

При отправке запросов клиентские приложения должны использовать **digest authentication** (RFC 7616) для аутентификации.

Все основные библиотеки HTTP-запросов инкапсулируют digest authentication. См. раздел Authentication в Quick Start Guide.

**Три вида пользователей с разными правами:**
- **Administrator** ("admin") — доступ ко всем поддерживаемым ресурсам, должен оставаться активированным всё время.
- **Operator** — доступ к общим ресурсам и части продвинутых ресурсов.
- **Normal User** — доступ только к общим ресурсам.

#### 3.3.2 User Permission

См. выше — три уровня прав.

#### 3.3.3 Information Encryption

При интеграции ISAPI сервис HTTPS устройств включён по умолчанию. При связи через HTTPS информация передаётся безопасно.

### 3.4 Video Streaming

#### 3.4.1 Audio and Video Stream

ISAPI поддерживает получение и настройку параметров медиапотока устройства: разрешение видео, формат кодирования, поток.

Камеры поддерживают стандартный **RTSP** (RFC 7826). Клиентские приложения получают поток от устройств через RTSP. Детали — раздел **Real-Time Live View** и **Playback** в Quick Start Guide.

#### 3.4.2 Metadata

Метаданные — структурированная интеллектуальная информация, генерируемая интеллектуальными устройствами. При получении аудио/видео потока через RTSP метаданные возвращаются устройством одновременно. Например, для отображения рамки лица, информации о лице, рамки ТС, номера ТС, информации о ТС на видеопотоке — клиентское приложение может наложить эту информацию на видеоизображение.

Перед использованием метаданных нужно включить функцию метаданных устройства, затем получить поток через RTSP. Некоторые устройства поддерживают подписку на метаданные по типу. Детали — раздел **Metadata Management**.

---

## 4. Quick Start Guide

### 4.1 Authentication

При отправке запросов клиентские приложения должны использовать digest authentication (RFC 7616).

Клиентским приложениям достаточно вызывать API класс-библиотеки для реализации digest authentication.

#### 4.1.1 C/C++ (libcurl)

```cpp
// #include <curl/curl.h>
// Callback Function
static size_t OnWriteData(void* buffer, size_t size, size_t nmemb, void* lpVoid)
{
    std::string* str = dynamic_cast<std::string*>((std::string *)lpVoid);
    if( NULL == str || NULL == buffer )
    {
        return -1;
    }
    char* pData = (char*)buffer;
    str->append(pData, size * nmemb);
    return nmemb;
}

std::string strUrl = "http://192.168.18.84:80/ISAPI/System/deviceInfo";
std::string strResponseData;
CURL *pCurlHandle = curl_easy_init();
curl_easy_setopt(pCurlHandle, CURLOPT_CUSTOMREQUEST, "GET");
curl_easy_setopt(pCurlHandle, CURLOPT_URL, strUrl.c_str());
// Set the user name and password
curl_easy_setopt(pCurlHandle, CURLOPT_USERPWD, "admin:admin12345");
// Set the authentication method to the digest authentication
curl_easy_setopt(pCurlHandle, CURLOPT_HTTPAUTH, CURLAUTH_DIGEST);
// Set the callback function
curl_easy_setopt(pCurlHandle, CURLOPT_WRITEFUNCTION, OnWriteData);
// Set the parameters of the callback function to get the returned information
curl_easy_setopt(pCurlHandle, CURLOPT_WRITEDATA, &strResponseData);
// Timeout settings for receiving the data. If receiving data is not completed within 5 seconds, the application will exit directly
curl_easy_setopt(pCurlHandle, CURLOPT_TIMEOUT, 5);
// Set the redirection times to avoid too many redirections
curl_easy_setopt(pCurlHandle, CURLOPT_MAXREDIRS, 1);
// Connection timeout duration. If the duration is too short, the client application will be disconnected before the data request sent by the application reaches the device
curl_easy_setopt(pCurlHandle, CURLOPT_CONNECTTIMEOUT, 5);
CURLcode nRet = curl_easy_perform(pCurlHandle);
if (0 == nRet)
{
    // Output the received message
    std::cout << strResponseData << std::endl;
}
curl_easy_cleanup(pCurlHandle);
```

#### 4.1.2 C# (WebClient)

```csharp
// using System.Net;
// using System.Net.Security;
try
{
    string strUrl = "http://192.168.18.84:80/ISAPI/System/deviceInfo";
    WebClient client = new WebClient();
    // Set the user name and password
    client.Credentials = new NetworkCredential("admin", "admin12345");
    byte[] responseData = client.DownloadData(strUrl);
    string strResponseData = Encoding.UTF8.GetString(responseData);
    // Output received information
    Console.WriteLine(strResponseData);
}
catch (Exception ex)
{
    Console.WriteLine(ex.Message);
}
```

#### 4.1.3 Java (HttpClient)

```java
// import org.apache.commons.httpclient.HttpClient;
String url = "http://192.168.18.84:80/ISAPI/System/deviceInfo";
HttpClient client = new HttpClient();
// Set the user name and password
UsernamePasswordCredentials creds = new UsernamePasswordCredentials("admin", "admin12345");
client.getState().setCredentials(AuthScope.ANY, creds);
GetMethod method = new GetMethod(url);
method.setDoAuthentication(true);
int statusCode = client.executeMethod(method);
byte[] responseData = method.getResponseBodyAsString().getBytes(method.getResponseCharSet());
String strResponseData = new String(responseData, "utf-8");
method.releaseConnection();
// Output received information
System.out.println(strResponseData);
```

#### 4.1.4 Python (requests)

```python
# -*- coding: utf-8 -*-
import requests

request_url = 'http://192.168.18.84:80/ISAPI/System/deviceInfo'
# Set the authentication information
auth = requests.auth.HTTPDigestAuth('admin', 'admin12345')
# Send the request and receive response
response = requests.get(request_url, auth=auth)
# Output response content
print(response.text)
```

### 4.2 Message Parsing

#### 4.2.1 Message Format

Запросы и ответы обычно передаются в текстовом формате XML или JSON. Данные прошивок и конфигурационных файлов — в бинарном формате. Запрос также может быть в форматe form (multipart/form-data).

##### 4.2.1.1 XML

`Content-Type` заголовков обычно `application/xml; charset="UTF-8"`.

XML-сообщения кодируются в UTF-8. Пространство имён по умолчанию — `http://www.isapi.org/ver20/XMLSchema`, версия ISAPI XML — `2.0`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<NodeList xmlns="http://www.isapi.org/ver20/XMLSchema" version="2.0">
    <Node>
        <id>1</id>
        <enabled>true</enabled>
        <nodeName>nodeName</nodeName>
        <level>level1</level>
    </Node>
</NodeList>
```

##### 4.2.1.2 JSON

`Content-Type` обычно `application/json`.

Для отличия API с XML от API с JSON, ISAPI добавляет query-параметр `format=json` ко всем URL с JSON-сообщениями:
`http://192.168.1.1:80/ISAPI/System/Sensor/thermometrySensor?format=json`

URL без `format=json` обычно используют XML (могут быть исключения — формат определяется описанием API).

JSON-сообщения кодируются UTF-8.

##### 4.2.1.3 Binary Data

Для прошивок и конфигурационных файлов `Content-Type` обычно `application/octet-stream`.

##### 4.2.1.4 Form (multipart/form-data)

Когда несколько частей данных отправляются одновременно (например, информация о персоне и фото лица при добавлении в face picture library), `Content-Type` — `multipart/form-data, boundary=AaB03x`, где boundary разделяет тело HTTP на несколько частей, каждая — со своими заголовками и телом.

В `Content-Disposition` заголовков формы: `name` — обязательное имя элемента формы, `filename` — имя файла тела элемента (обязательно, только если тело — файл). `Content-Length` — длина тела, начиная после CRLF и до следующего `--boundary`.

**Пример запроса от клиента:**

```
POST /ISAPI/Intelligent/FDLib/pictureUpload
Content-Type: multipart/form-data; boundary=e5c2f8c5461142aea117791dade6414d
Content-Length: 56789

--e5c2f8c5461142aea117791dade6414d
Content-Disposition: form-data; name="PictureUploadData";
Content-Type: application/xml
Content-Length: 1234

<PictureUploadData/>
--e5c2f8c5461142aea117791dade6414d
Content-Disposition: form-data; name="face_picture"; filename="face_picture.jpg";
Content-Type: image/jpeg
Content-Length: 34567

Picture Data
--e5c2f8c5461142aea117791dade6414d--
```

**Связь узлов form-полей:**

| Node Name | Form Field | Description |
|---|---|---|
| `pid` | `name` | `pid` в XML/JSON соответствует атрибуту `name` в Content-Disposition заголовков формы |
| `contentid` | `Content-ID` | `contentid` в XML/JSON соответствует `Content-ID` в заголовках формы |
| `filename` | `filename` | `filename` в XML/JSON соответствует атрибуту `filename` в Content-Disposition заголовков формы |

**Примеры ответа устройства** (см. полный пример в оригинале, стр. 12) — включает JSON-объект `mixedTargetDetection` с полями `ipAddress`, `macAddress`, `channelID`, `dateTime`, `eventType`, `CaptureResult` с `Human.Rect`, `contentID1/2`, `pId1/2`.

**Примечания к RFC:**
- Строго рекомендуется включать `Content-Length` в заголовок сущности; нет требования включать в заголовок каждого элемента формы. Отсутствие `Content-Length` должно учитываться при парсинге формы клиентом и устройством.
- Во избежание конфликта между содержимым сообщения и значением boundary, рекомендуется использовать длинную и сложную строку.

### 4.2.2 Annotation

Описания полей запросов/ответов ISAPI помечены аннотациями в примерах сообщений:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<NodeList xmlns="http://www.isapi.org/ver20/XMLSchema" version="2.0">
  <!--ro, req, object, node list, attr:version{req, string, version No., range:[,]}-->
  <Node>
    <!--ro, opt, object, node information-->
    <id>
      <!--ro, req, int, node No., range:[,], step:, unit:, unitType:-->1
    </id>
    <enabled>
      <!--ro, opt, bool, whether to enable-->true
    </enabled>
    <nodeName>
      <!--ro, req, string, node name, range:[1,32]-->test
    </nodeName>
    <level>
      <!--ro, opt, enum, level, subType:string,
      [level1#level 1,level2#level 2,level3#level 3]-->level1
    </level>
  </Node>
</NodeList>
```

Пример JSON:

```json
{
  "name": "test",
  /*ro, req, string, name, range:[1,32]*/
  "type": "type1",
  /*ro, req, enum, type, subType:string, [type1#type 1,type2#type 2]*/
  "enabled": true,
  /*ro, opt, bool, enable or not, desc:xxxxxxx*/
  "NodeList": {
    /*opt, object, node list, dep:and,{$.enabled,eq,true}*/
    "scene": 1,
    /*req, enum, scene, subType:int, [1#scene 1; 2#scene 2; 3#scene 3]*/
    "ID": 1
    /*req, int, No., range:[1,8], step:, unit:, unitType:*/
  }
}
```

**Таблица ключевых аннотаций:**

| Аннотация | Описание | Примечание |
|---|---|---|
| `ro` | Read-Only | Поле можно только получить, нельзя редактировать |
| `wo` | Write-Only | Поле можно только редактировать, нельзя получить |
| `req` | Required | Обязательное поле для запроса и ответа |
| `opt` | Optional | Опциональное поле для запроса и ответа |
| `dep` | Dependent | Поле действительно и обязательно при выполнении конкретных условий |
| `object` | Field Type: Object | Содержит несколько подполей |
| `list` | Field Type: List | `subType` — тип данных элементов списка |
| `subType`(строка) | Field Type: String | Диапазон — макс./мин. размер строки |
| `int` | Field Type: Int | Диапазон — макс./мин. значение |
| `float` | Field Type: Float | Диапазон — макс./мин. значение |
| `bool` | Field Type: Boolean | `true` или `false` |
| `enum` | Field Type: Enumeration | `subType` — тип перечислителей (string/int), `[]` — все варианты |
| `subType` | Sub-Type of Field | Используется при `type` = `list` или `enum` |
| `desc` | Field Description | Подробное описание поля |

### 4.2.3 Capability Set

ISAPI разработал наборы возможностей (capability sets) почти для всех функций, API и полей. URL для получения capability set заканчиваются на `/capabilities`. Некоторые URL содержат query-параметры: `/capabilities?format=json&type=xxx`.

**Два типа полей в capability-сообщении:**
1. Поддерживает ли устройство функцию.
2. Диапазон значений поля API.

**Поддержка функции:** обычно в формате `isSupportXxxxxxxx` — указывает, поддерживает ли устройство функцию и набор API для её реализации.

**Пример JSON:**

```json
{
  "isSupportMap": true,
  /*ro, opt, bool, whether it supports the e-map function, desc:/ISAPI/SDT/Management/map/capabilities?format=json*/
  "isSupportAlgTrainResourceInfo": true,
  "isSupportAlgTrainAuthInfo": true,
  "isSupportAlgTrainNodeList": true,
  "isSupportNAS": true
}
```

**Пример XML:**

```xml
<isSupportNetworkStatus>
  <!--ro, opt, bool, whether it supports searching the network status, desc: related API (/ISAPI/System/Network/status?format=json)-->true
</isSupportNetworkStatus>
```

**Диапазон значений поля** (максимум, минимум, опции для bool/int/string/enum):

JSON:
```json
{
  "boolType": { "@opt": [true, false] },
  "integerType": { "@min": 0, "@max": 100 },
  "stringType": { "@min": 0, "@max": 32 },
  "enumType": { "@opt": ["enum1", "enum2", "enum3"] }
}
```

XML:
```xml
<boolType opt="true,false" def="true">true</boolType>
<integerType min="0" max="100">50</integerType>
<stringType min="0" max="64">test</stringType>
<enumType opt="red,white,black" def="red">white</enumType>
```

> **Примечание:** для одного capability set устройства разных моделей и версий могут возвращать разные результаты. Значения в документации — только примеры. Фактический capability set устройства имеет приоритет.

### 4.2.4 Time Format

ISAPI использует **ISO 8601** (соответствует W3C Standard Date and Time Formats).

**Формат:** `YYYY-MM-DDThh:mm:ss.sTZD`

- `YYYY` — год (4 цифры)
- `MM` — месяц (2 цифры, 01–12)
- `DD` — день (2 цифры, 01–31)
- `hh` — час (00–23, 24-часовой формат)
- `mm` — минута (00–59)
- `ss` — секунда (00–59)
- `s` — дробная часть секунды (одна и более цифр)
- `TZD` — идентификатор часового пояса (`Z` или `+hh:mm` или `-hh:mm`)

**Пример:** `2017-08-16T20:17:06.123+08:00` — 20:17:06.123 16 августа 2017 (локальное время на 8 часов впереди UTC). `+` означает локальное время впереди UTC, `-` — позади.

**Переход на летнее время (DST):**

После включения DST локальное время и разница со временем изменяются относительно UTC, значения соответствующих полей также меняются. Отключение DST даёт обратный эффект.

**Пример:** В 1986 г. DST действовал с 4 мая 2:00 (GMT+8). Во время DST часы переводились на час вперёд (на один час меньше в этот день). При окончании DST 14 сентября 1986 г. в 2:00 часы переводились на час назад (на один час больше в этот день):

- DST Starts: `1986-05-04T02:00:00+08:00` → `1986-05-04T03:00:00+09:00`
- DST Ends: `1986-09-14T02:00:00+09:00` → `1986-09-14T01:00:00+08:00`

**Примечания:**
- Разница во времени не может использоваться для простого определения часового пояса — при старте DST разница изменяется и не отражает реальный часовой пояс.
- И **TZ** (UTC-время, например `1986-05-03T18:00:00Z`), и **TD** (локальное время+разница, например `1986-05-04T02:00:00+08:00`) соответствуют стандартам ISO 8601. В ISAPI рекомендуется использовать **TD**-формат в сообщениях от пользовательских приложений и устройств.
- Некоторые старые устройства возвращают время в **TZ**-формате. Для совместимости добавлено дополнительное поле `timeDiff`:

```json
{
  "dateTime": "1986-05-03T18:00:00Z",
  /*device time. TZ format = UTC time, TD format = time difference between device's local time and UTC*/
  "timeDiff": "+08:00"
  /*optional, time difference between the local time and UTC time. If this field does not exist, the user application will convert the dateTime into the local time for use*/
}
```

Пользовательские приложения должны поддерживать оба формата (TD и TZ) при разборе времени в сообщениях от устройств.

### 4.2.5 Character Set

Для предотвращения ошибок из-за нестандартных символов ISAPI ограничивает допустимые значения полей типа `string`:

**Single-byte character set:**
- строчные буквы (a-z)
- заглавные буквы (A-Z)
- цифры (0-9)
- специальные символы (см. таблицу ниже)

**Multi-byte character set:** символы языков на основе Unicode, кодированные UTF-8 (RFC 2044).

**Таблица специальных символов:**

| № | Название | Символ | № | Название | Символ |
|---|---|---|---|---|---|
| 1 | Open Parenthesis | `(` | 18 | Dollar Sign | `$` |
| 2 | Close Parenthesis | `)` | 19 | Percent Sign | `%` |
| 3 | Plus Sign | `+` | 20 | Ampersand | `&` |
| 4 | Comma | `,` | 21 | Close Single Quotation Mark | `'` |
| 5 | Minus Sign | `-` | 22 | Asterisk | `*` |
| 6 | Period | `.` | 23 | Slash | `/` |
| 7 | Semicolon | `;` | 24 | Smaller Than | `<` |
| 8 | Equal Sign | `=` | 25 | Greater Than | `>` |
| 9 | At Sign | `@` | 26 | Question Mark | `?` |
| 10 | Open Square Bracket | `[` | 27 | Caret | `^` |
| 11 | Close Square Bracket | `]` | 28 | Open Single Quotation Mark | `` ` `` |
| 12 | Underscore | `_` | 29 | Vertical Bar | `\|` |
| 13 | Open Brace | `{` | 30 | Tilde | `~` |
| 14 | Close Brace | `}` | 31 | Double Quotation Marks | `"` |
| 15 | Space | ` ` | 32 | Colon | `:` |
| 16 | Exclamation Mark | `!` | 33 | Backslash | `\` |
| 17 | Octothorpe | `#` | | | |

**Допустимые символы в специальных полях:**

- **User name:** строчные/заглавные буквы, цифры, символы №1–№30.
- **Password:** строчные/заглавные буквы, цифры, символы №1–№33.
- **Названия для отображения на UI** (device name, person name, face picture library name и др.): строчные/заглавные буквы, цифры, символы №1–№15 + multi-byte символы.
- **Обычные поля типа string:** по умолчанию — строчные/заглавные буквы, цифры, символы №1–№15 + multi-byte символы.

### 4.2.6 Error Processing

При неудачном запросе через ISAPI (HTTP-статус ≠ 200) устройство возвращает HTTP-статус и код ошибки ISAPI. HTTP-статусы — RFC 2616 раздел 10. ISAPI error codes — см. Error Code Dictionary.

**Пример сообщения об ошибке:**

```
HTTP/1.1 403 Forbidden
Content-Type: application/json; charset="UTF-8"
Date: Thu, 15 Jul 2021 20:43:30 GMT
Content-Length: 229
Connection: Keep-Alive

{
  "requestURL": "/ISAPI/Event/triggers/notifications/channels/whiteLightAlarm",
  "statusCode": 4,
  "statusString": "Invalid Operation",
  "subStatusCode": "notSupport",
  "errorCode": 1073741825,
  "errorMsg": "notSupport"
}
```

### 4.3 Event Uploading

Когда правила, настроенные на устройстве, срабатывают, устройство генерирует сообщения о событиях (например, motion detection) и активно загружает их клиенту. ISAPI поддерживает **три метода** получения событий, загруженных устройством:
1. **Arming mode** (режим постановки на охрану)
2. **Listening mode** (режим прослушивания)
3. **Via subscription** (через подписку)

#### 4.3.1 Listening

После включения клиентом listening-сервиса, при возникновении события устройство активно отправляет информацию о событии на настроенный адрес приёма события. Адрес должен быть валидным и настроенным на устройстве.

**Примечания:**
- Клиент и event-сервис могут быть одной программой.
- В режиме listening heartbeat-информация на устройствах не генерируется.

##### 4.3.1.1 API Calling Flow

1. **Проверить поддержку конфигурации параметров listening host:**
   `GET /ISAPI/Event/notification/httpHosts/capabilities`
   Если возвращён узел `<HttpHostNotificationCap>` со значением `true` — устройство поддерживает конфигурацию listening host.

2. **Настроить параметры listening host:**
   - Настроить все listening hosts: `PUT /ISAPI/Event/notification/httpHosts?security=<security>&iv=<iv>`
   - Получить все listening hosts: `GET /ISAPI/Event/notification/httpHosts?security=<security>&iv=<iv>`
   - Настроить один listening host: `PUT /ISAPI/Event/notification/httpHosts/<hostID>?security=<security>&iv=<iv>`
   - Получить один listening host: `GET /ISAPI/Event/notification/httpHosts/<hostID>?security=<security>&iv=<iv>`

3. **Включить listening-сервис** listening host.

4. **(Опционально) Протестировать listening-сервис:**
   `POST /ISAPI/Event/notification/httpHosts/<hostID>/test`
   Платформа применяет команду к устройству для проверки доступности listening host: `POST /ISAPI/Event/notification/httpHosts/<hostID>/test`.

5. **Listening host принимает информацию о событии от устройства.** При возникновении события устройство создаёт соединение с клиентом и активно загружает информацию тревоги. См. **Event Messages**.

> Примечание: параметры listening (например, timeout) также можно настроить через URL: `/ISAPI/Event/notification/httpHosts/<hostID>/uploadCtrl`.

##### 4.3.1.2 Event Messages

**1. Без бинарных данных:**

`Content-Type` заголовков запроса от устройства обычно `application/xml` или `application/json`:

```
POST Request_URI HTTP/1.1
Host: data_gateway_ip:port
Accept-Language: en-us
Date: YourDate
Content-Type: application/xml;
Content-Length: text_length
Connection: keep-alive

<EventNotificationAlert/>
```

Ответ listening host:
```
HTTP/1.1 200 OK
Date: YourDate
Connection: close
```

**2. С бинарными данными:**

Формат — HTTP form (`multipart/form-data`). `Content-Type` — `multipart/form-data, boundary=<frontier>`. См. RFC 1867.

```
POST Request_URI HTTP/1.1
Host: device_ip:port
Accept-Language: en-us
Date: YourDate
Content-Type: multipart/form-data;boundary=<frontier>
Content-Length: text_length
Connection: keep-alive

--<frontier>
Content-Disposition: form-data; name="Event_Type"
Content-Type: text/xml

<EventNotificationAlert/>
--<frontier>
Content-Disposition: form-data; name="Picture_Name"
Content-Length: image_length
Content-Type: image/jpeg

[Picture Data]
--<frontier>--
```

Ответ listening host:
```
HTTP/1.1 200 OK
Date: YourDate
Connection: close
```

**Описания ключевых слов:**

| Keyword | Example | Description |
|---|---|---|
| Content-Type | `multipart/form-data; boundary=frontier` | Тип содержимого — form-format данные |
| boundary | `frontier` | Разделитель сообщения формы: начинается с `--boundary`, заканчивается `--boundary--` |
| Content-Disposition | `form-data; name="Picture_Name";` | Описание содержимого — `form-data` = часть form-данных |
| filename | `"Picture_Name"` | Имя файла — относится к сообщению формы |
| Content-Length | `10` | Длина содержимого, от следующего `\r\n` до следующего `--boundary` |

##### 4.3.1.3 Exception Handling — Error Codes

| statusCode | statusString | subStatusCode | errorCode | Description |
|---|---|---|---|---|
| 6 | Invalid Content | eventNotSupport | `0x60001024` | Event subscription is not supported |

---

## 5. Device (General)

### 5.1 Arming and Subscription

#### 5.1.1 Introduction

С arming и subscription клиент может устанавливать постоянное HTTP-соединение с устройством и непрерывно получать сообщения о событиях от устройства.

Для ISAPI event arming клиент может получать все типы событий методом `GET`, или получать только подписанные события методом `POST`.

#### 5.1.2 API Calling Flow

##### 5.1.2.1 Without Subscription

1. **Установить соединение для arming:**
   `GET /ISAPI/Event/notification/alertStream`
   Необходимо установить `Connection: keep-alive` в HTTP-заголовках.

2. Полученные события можно разделять и разбирать по boundary. См. "Parsing Event Messages" ниже.

3. Отключить arming-соединение, когда события больше не нужны.

##### 5.1.2.1.2 Syntax

```
GET /ISAPI/Event/notification/alertStream HTTP/1.1
Host: <data_gateway_ip>
Connection: Keep-Alive

HTTP/1.1 401 Unauthorized
Date: Sun, 01 Apr 2018 18:58:53 GMT
Server:
Content-Length: 178
Content-Type: text/html
Connection: keep-alive
Keep-Alive: timeout=10, max=99
WWW-Authenticate: Digest qop="auth", realm="IP Camera(C2183)", nonce="4e5468694e7a42694e7a4d364f4449354d7a6b354d54513d", stale="FALSE"

GET /ISAPI/Event/notification/alertStream HTTP/1.1
Authorization: Digest username="admin", realm="IP Camera(C2183)", nonce="4e5468694e7a42694e7a4d364f4449354d7a6b354d54513d", uri="/ISAPI/Event/notification/alertStream", cnonce="3d183a245b8729121ae4ca3d41b90f18", nc=00000001, qop="auth", response="f2e0728991bb031f83df557a8f185178"
Host: 10.6.165.192

HTTP/1.1 200 OK
MIME-Version: 1.0
Connection: close
Content-Type: multipart/form-data; boundary=<frontier>

--<frontier>
Content-Type: application/xml; charset="UTF-8"
Content-Length: text_length

<EventNotificationAlert/>
--<frontier>
Content-Disposition: form-data; name="Picture_Name"
Content-Type: image/jpeg
Content-Length: image_length

[Image Data]
--<frontier>
```

> Примечание: `<data_gateway_ip>` и `<frontier>` — переменные, `[Image Data]` — сокращённое представление сырых данных изображения.

##### 5.1.2.2 Subscription

###### 5.1.2.2.1 API Calling Flow

1. **Получить системные возможности устройства:**
   `GET /ISAPI/System/capabilities`

2. **Проверить поддержку event subscription:** проверить `isSupportSubscribeEvent` — существует и `true`. Если отсутствует или `false` — устройство не поддерживает подписку.

3. **Получить capability arming with subscription:**
   `GET /ISAPI/Event/notification/subscribeEventCap`

4. **Установить соединение arming with subscription:**
   `POST /ISAPI/Event/notification/subscribeEvent`
   Установить `Connection: keep-alive`.

5. **(Опционально) Изменить параметры существующей подписки:**
   Сначала получить параметры: `GET /ISAPI/Event/notification/subscribeEvent/<subscribeEventID>`
   Затем изменить на основе существующих параметров: `PUT /ISAPI/Event/notification/subscribeEvent/<subscribeEventID>`

6. **Получить события от устройства.** Сообщения разделяются и разбираются по boundary. См. **Event Messages Parsing** ниже.

7. **(Опционально) Прекратить соединение arming with subscription:**
   `PUT /ISAPI/Event/notification/unSubscribeEvent?ID=<subscribeEventID>`
   При связи с устройством напрямую по HTTP вызывать этот API не требуется — достаточно завершить соединение.

> **Примечание:** на arming-соединении передаётся три типа данных: `<SubscribeEventResponse/>`, `<EventNotificationAlert/>` и данные изображений. `<SubscribeEventResponse/>` — первая форма от устройства после установления arming (см. параметры ответа URL `POST /ISAPI/Event/notification/subscribeEvent`); `<EventNotificationAlert/>` — содержимое события или heartbeat (тип события — поле `eventType`, например для heartbeat значение `eventType` — `heartBeat`).

###### 5.1.2.2.2 Example

```
POST /ISAPI/Event/notification/subscribeEvent HTTP/1.1
Host: device_ip
Accept-Language: zh-cn
Date: YourDate
Content-Type: application/xml;
Content-Length: text_length
Connection: Keep-Alive

<SubscribeEvent/>

HTTP/1.1 401 Unauthorized
Date: Sun, 01 Apr 2018 18:58:53 GMT
...
WWW-Authenticate: Digest qop="auth", realm="IP Camera(C2183)", nonce="4e5468694e7a42694e7a4d364f4449354d7a6b354d54513d", stale="FALSE"

POST /ISAPI/Event/notification/subscribeEvent HTTP/1.1
Authorization: Digest username="admin",realm="IP Camera(C2183)",nonce="4e5468694e7a42694e7a4d364f4449354d7a6b354d54513d",uri="/ISAPI/Event/notification/alertStream",cnonce="3d183a245b8729121ae4ca3d41b90f18",nc=00000001,qop="auth",response="f2e0728991bb031f83df557a8f185178"
Host: device_ip

<SubscribeEvent/>

HTTP/1.1 200 OK
MIME-Version: 1.0
Connection: close
Content-Type: multipart/mixed; boundary=<frontier>

--<frontier>
Content-Type: application/xml; charset="UTF-8"
Content-Length: text_length

<SubscribeEventResponse/>
--<frontier>
Content-Type: application/xml; charset="UTF-8"
Content-Length: text_length

<EventNotificationAlert/>
--<frontier>
Content-Disposition: form-data; name="Picture_Name"
Content-Type: image/pjpeg
Content-Length: image_length

[Picture Data]
--<frontier>
```

##### 5.1.2.3 Event Messages Parsing

После установления arming-соединения данные отправляются устройством в формате HTTP form (`multipart/form-data`). `Content-Type` — `multipart/form-data, boundary=AaB03x`. Устройство обычно не закрывает arming-соединение активно, поэтому не отправляет символ конца форм `--AaB03x--` на arming-соединении.

**Пример:**

```
HTTP/1.1 200 OK
Content-Type: multipart/form-data; boundary=AaB03x
Connection: keep-alive
--AaB03x
Content-Disposition: form-data; name="ANPR.xml"; filename="ANPR.xml";
Content-Type: application/xml
Content-Length: 9

<ANPR/>
--AaB03x
Content-Disposition: form-data; name="licensePlatePicture.jpg"; filename="licensePlatePicture.jpg";
Content-Type: image/jpeg
Content-Length: 14

Image Data
--AaB03x--
```

**Ключевые слова:**

| Keyword | Example | Description |
|---|---|---|
| Content-Type | `multipart/form-data; boundary=AaB03x` | multipart/form-data = данные в формате form |
| boundary | `AaB03x` | Разделитель: `--boundary` — начало, `--boundary--` — конец всего form-сообщения |
| Content-Disposition | `form-data; name="ANPR.xml"; filename="ANPR.xml";` | Описание содержимого |
| name | `"ANPR.xml"` | Имя формы |
| filename | `"ANPR.xml"` | Имя файла формы |
| Content-Length | `9` | Длина содержимого от следующего `\r\n` до следующего `--boundary` |

### 5.1.3 Restriction Description

Arming (с подпиской или без) использует постоянное HTTP/HTTPS-соединение. Из-за симплексного режима связи HTTP, после установления arming-соединения устройство непрерывно отправляет сообщения о событиях, а клиент не может отправлять сообщения устройству через это соединение.

После времени heartbeat, если сообщение от устройства не получено — следует отключить arming-соединение и попытаться установить новое.

### 5.1.4 Sample Messages

#### 5.1.4.1 Establish Arming Subscription

```
POST /ISAPI/Event/notification/subscribeEvent HTTP/1.1
Authorization: Digest username="admin",realm="IP Camera(C2183)",nonce="4e5468694e7a42694e7a4d364f4449354d7a6b354d54513d",uri="/ISAPI/Event/notification/alertStream",cnonce="3d183a245b8729121ae4ca3d41b90f18",nc=00000001,qop="auth",response="f2e0728991bb031f83df557a8f185178"
Host: device_ip

<SubscribeEvent/>
```

#### 5.1.4.2 The Device Responses and Uploads an Event Message

```
HTTP/1.1 200 OK
MIME-Version: 1.0
Connection: close
Content-Type: multipart/mixed; boundary=<frontier>

--<frontier>
Content-Type: application/xml; charset="UTF-8"
Content-Length: text_length

<SubscribeEventResponse/>
--<frontier>
Content-Type: application/xml; charset="UTF-8"
Content-Length: text_length

<EventNotificationAlert version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema">
    <ipAddress>10.17.133.46</ipAddress>
    <portNo>80</portNo>
    <protocol>HTTP</protocol>
    <macAddress>44:19:b6:6d:24:85</macAddress>
    <channelID>1</channelID>
    <dateTime>2017-05-04T11:20:02+08:00</dateTime>
    <activePostCount>0</activePostCount>
    <eventType>heartBeat</eventType>
    <eventState>active</eventState>
    <eventDescription>heartBeat</eventDescription>
</EventNotificationAlert>
--<frontier>
Content-Disposition: form-data; name="Picture_Name"
Content-Type: image/pjpeg
Content-Length: image_length
Content-ID: image_ID

[Picture Data]
--<frontier>
```

---

## 5.2 Calling Flow of Device Packet Capture

### 5.2.1 Function Introduction

При возникновении проблем после развёртывания устройства на площадке, захват пакетов взаимодействия между устройством и внешней сетью помогает разработчикам в отладке. Захват пакетов может храниться локально на устройстве, файлы захвата экспортируются после завершения захвата. Также файлы захвата пакетов могут загружаться в облачное хранилище, а данные захвата пакетов можно получить в реальном времени, даже если у устройства нет места для хранения.

1. **Захват пакетов устройства:** сохранение файлов захвата на локальном устройстве с экспортом после завершения захвата. Также поддерживается загрузка файлов захвата пакетов в облачное хранилище после завершения захвата, тогда клиент получает URL хранилища и скачивает файлы из облачного хранилища.

2. **Захват пакетов устройства в реальном времени:** после включения устройство возвращает URI для скачивания данных захвата пакетов. Клиент может передать этот URI в браузер для скачивания данных пакетов. Устройство передаёт данные пакетов через **HTTP Chunked**, пользователи могут сохранить данные пакетов через браузер.

### 5.2.2 API Calling Flow

#### 5.2.2.1 Device Packet Capture

1. **Получить системные возможности устройства:**
   `GET /ISAPI/System/capabilities`
   Узнать, поддерживает ли устройство захват пакетов, по полю: `<isSupportNetworkCapture>true</isSupportNetworkCapture>`.

2. **Проверить поддержку захвата пакетов устройством:**
   `GET /ISAPI/System/networkCapture/capabilities?format=json`
   Если `isSupportManualControl` = `true` — устройство поддерживает захват пакетов. Если `isSupportManualControlAsyn` = `true` — устройство поддерживает асинхронный захват пакетов.

3. **Получить информацию о пути хранения захвата пакетов устройства:**
   `GET /ISAPI/System/networkCapture/StoragePathInfo?format=json`

4. **Настроить параметры захвата пакетов устройства** (длительность захвата, путь хранения, порт, адрес):
   `PUT /ISAPI/System/networkCapture/captureParams?format=json`

5. **Получить параметры захвата пакетов устройства:**
   `GET /ISAPI/System/networkCapture/captureParams?format=json`

6. **Начать захват пакетов устройства:** в зависимости от параметров файлы захвата могут сохраняться локально для экспорта после завершения, или загружаться в облачное хранилище и скачиваться по URL хранилища, или данные захвата возвращаются в реальном времени.
   `PUT /ISAPI/System/networkCapture/manualStart?format=json&asyn=<asyn>&realTime=<realTime>`

   **Примечание:**
   - Если API не содержит URL-параметров — файл захвата сохраняется на локальном устройстве.
   - Если API содержит `asyn=true` — файл захвата автоматически загружается в облачное хранилище после завершения захвата.

7. После начала захвата можно многократно получать статус захвата: идёт ли захват, размер данных захвата, прогресс и URL хранилища для загрузки данных в облако.
   `GET /ISAPI/System/networkCapture/manualStatus?format=json`

8. Захват пакетов можно остановить в любое время:
   `PUT /ISAPI/System/networkCapture/manualStop?format=json`

9. **(Опционально)** Если данные захвата пакетов хранятся на локальном устройстве, требуется экспорт файлов захвата. Если файлы сохранены в облачное хранилище или захвачены в реальном времени — экспорт не требуется.
   `GET /ISAPI/System/networkCapture/exportFile?format=json`

#### 5.2.2.2 Device Real-Time Packet Capture

Процесс захвата пакетов в реальном времени (User → Web → Device → Browser):

1. **Получить системные возможности устройства:**
   `GET /ISAPI/System/capabilities`
   `<isSupportStartNetworkCapture>true</isSupportStartNetworkCapture>` — устройство поддерживает начало захвата пакетов.
   `<isSupportStopNetworkCapture>true</isSupportStopNetworkCapture>` — устройство поддерживает остановку захвата пакетов.
   `<isSupportGetNetworkCaptureStatus>true</isSupportGetNetworkCaptureStatus>` — устройство поддерживает получение статуса захвата пакетов.

2. **Получить возможности параметров захвата пакетов:**
   `GET /ISAPI/System/NetworkCaptureParams/capabilities?format=json`
   Поле `realTimeEnabled` указывает, поддерживает ли устройство захват пакетов в реальном времени.

3. **Установить поле `realTimeEnabled` = `true`** в параметрах, применяемых к устройству для начала захвата пакетов устройства. Устройство возвращает URI, клиент скачивает данные захвата в реальном времени с устройства через браузер.
   `POST /ISAPI/System/StartNetworkCapture?format=json&security=<security>&iv=<iv>`

   **Примечание:** если при начале захвата пакетов содержится `realTimeEnabled=true` — это означает, что данные захвата пакетов загружаются в реальном времени через HTTP Chunked. URL для скачивания возвращённых данных захвата действителен **30 секунд** по умолчанию. При попытке скачивания после этого времени устройство должно вернуть HTTP-статус **404**.

4. После начала захвата пакетов можно многократно получать статус захвата: идёт ли захват и размер данных.
   `GET /ISAPI/System/GetNetworkCaptureStatus?format=json`

5. Захват пакетов можно остановить в любое время:
   `POST /ISAPI/System/StopNetworkCapture?format=json`

---

## 5.3 Device Peripherals Upgrade

### 5.3.1 Introduction to the Function

Платформа, клиентское ПО или веб-клиент в LAN обновляет периферию устройства через ISAPI.

### 5.3.2 API Calling Flow

Диаграмма последовательности (Platform → ISAPI → Device → RS-485/RF433/868/serial ports → Peripheral):

1. **Получить системную возможность устройства:**
   `GET /ISAPI/System/capabilities`
   Проверить поддержку обновления периферии: если поле `isSupportAcsUpdate` возвращено и `true` — устройство поддерживает функцию, иначе — нет.

2. **Получить возможность модуля обновления периферии:**
   `GET /ISAPI/System/AcsUpdate/capabilities`
   Получить типы и ID периферии, поддерживающей обновление.

3. **Платформа отправляет команду обновления:**
   `POST /ISAPI/System/updateFirmware?type=<type>&moduleAddress=<moduleAddress>&id=<indexID>`
   В URL: `type` — тип периферии, `moduleAddress` — адрес модуля периферии, `indexID` — ID периферии для обновления. Платформа применяет пакет обновления периферии к устройству.

4. **Получить прогресс обновления периферии:**
   `GET /ISAPI/System/upgradeStatus?type=<Type>`

5. Снова войти на устройство.

6. Получить информацию о последней версии периферии.

---

## 5.4 Device Time Sync

### 5.4.1 Introduction to the Function

Time sync — метод синхронизации времени всех устройств, подключённых к NTP-серверу, чтобы все устройства использовали единое время для предоставления связанных с временем функций. Поддерживаемые типы синхронизации: **NTP time sync, manual sync, satellite time sync, platform time synchronization** и др.

#### 5.4.1.1 NTP Time Sync

Локальная система, запускающая NTP, может получать синхронизацию от других источников времени (как клиент), другие часы могут синхронизироваться от локальной системы (как сервер), синхронизироваться с другими устройствами.

**Принцип работы NTP:** Устройство A и Устройство B соединены сетью, каждое следует своему независимому системному времени. Для авто-синхронизации можно настроить авто-синхронизацию времени устройства через NTP.

**Пример:**
Перед синхронизацией времени Устройства A и B: время A — 10:00:00, время B — 11:00:00. Устройство B настроено сервером NTP, поэтому время A должно синхронизироваться со временем B. Время передачи NTP-сообщения между A и B — 1 секунда.

**Процесс синхронизации системных часов:**
1. Устройство A отправляет NTP-сообщение Устройству B с временной меткой 10:00:00 (T1) — момент выхода из A.
2. Когда NTP-сообщение достигает B, B добавляет свою временную метку — 11:00:01 (T2).
3. NTP-сообщение выходит из B с временной меткой B — 11:00:02 (T3).
4. Устройство A получает ответное сообщение, локальное время A — 10:00:03 (T4).

**Устройство A вычисляет два важных параметра:**
- **Round-trip delay** NTP-сообщения: `Delay = (T4-T1) - (T3-T2) = 2 секунды`
- **Разница времени** между A и B: `offset = ((T2-T1)+(T3-T4))/2 = 1 час`

Устройство A может синхронизировать своё время со временем B согласно результатам вычислений.

### 5.4.2 API Calling Flow

#### 5.4.2.1 Time Sync Configuration

**1. Получить возможность управления синхронизацией времени устройства:**
`GET /ISAPI/System/time/capabilities`
Позволяет получить поддерживаемые типы синхронизации времени: NTP time sync, manual time sync, satellite time sync, EZ platform time sync.

**2. Настроить параметры управления синхронизацией времени устройства:**
- Получить: `GET /ISAPI/System/time`
- Настроить: `PUT /ISAPI/System/time`

- **NTP time synchronization**: см. раздел 4.2.2 NTP Time Sync (Client).
- **Manual time synchronization**: установить значение `timeMode` = `manual`, установить локальное время устройства в узлах `localTime`, `timeZone`.
- **Satellite time synchronization**: установить `timeMode` = `satellite`, установить локальное время устройства в узлах `satelliteInterval`.
- **Platform time synchronization**: установить `timeMode` = `platform`.

> **Примечание:** для manual time synchronization (смещение времени включает смещение часового пояса):
> - **Установка:** `localTime` — локальное время устройства (без смещения времени, формат: `2019-02-28T10:50:44`); `timeZone` — смещение времени локального времени устройства (формат без DST: `CST-8:00:00`; формат с DST: `CST-8:00:00DST00:30:00,M4.1.0/02:00:00,M10.5.0/02:00:00`).
> - **Получение:** `localTime` — локальное время устройства (со смещением времени, формат: `2019-02-28T10:50:44+8:30`); `timeZone` — аналогично.

#### 5.4.2.2 Time Zone Configuration

**1. Получить возможность конфигурации часового пояса устройства:**
`GET /ISAPI/System/capabilities` — если возвращён `isSupportTimeZone`, конфигурация часового пояса поддерживается.

**2. Настроить параметры часового пояса:**
- Получить: `GET /ISAPI/System/time/timeZone`
- Настроить: `PUT /ISAPI/System/time/timeZone`

Если DST отключён, пример возвращаемых параметров: `CST-8:00:00` — означает UTC+8, `-8:00:00` — локальное время UTC. Если DST включён: `CST-8:00:00DST00:30:00,M4.1.0/02:00:00,M10.5.2/02:00:00` — означает UTC+8, время DST на 30 минут опережает локальное время, DST начинается в 02:00:00 в первое воскресенье апреля и заканчивается в 02:00:00 во второй вторник октября. `MX.Y.Z`: X — месяц, Y — номер недели в месяце, Z — день недели (0-Sunday, 1-Monday, 2-Tuesday, 3-Wednesday, 4-Thursday, 5-Friday, 6-Saturday).

#### 5.4.2.3 NTP Time Sync (Client)

Локальная система, работающая как NTP-сервер, может получать синхронизацию от других источников (как клиент), синхронизировать другие часы (как сервер), синхронизироваться с другими устройствами. Процесс вызова (как клиент):

1. **Проверить поддержку синхронизации времени через NTP-сервер:**
   `GET /ISAPI/System/time/capabilities` — проверить, поддерживает ли `timeMode` NTP.

2. **Настроить параметры доступа к NTP-серверу** (поддерживается доступ по IP-адресу):
   - Получить capability: `GET /ISAPI/System/time/ntpServers/capabilities`
   - Настроить: `PUT /ISAPI/System/time/ntpServers`
   - Получить: `GET /ISAPI/System/time/ntpServers`

3. **Установить режим времени устройства = NTP:**
   Поддерживается установка `timeMode` = `NTP`.
   - Получить: `GET /ISAPI/System/time`
   - Настроить: `PUT /ISAPI/System/time`

#### 5.4.2.4 NTP Time Sync (Server Mode)

Процесс вызова (как сервер):

1. **Проверить поддержку конфигурации NTP-сервиса:**
   `GET /ISAPI/System/time/capabilities` — если возвращён `isSupportNtp`, устройство поддерживает управление синхронизацией времени.

2. **Установить NTP-сервер в режим сервера:**
   Поддерживается установка `mode` = `server`.
   - Capability: `GET /ISAPI/System/time/ntp/capabilities?format=json`
   - Настроить: `PUT /ISAPI/System/time/ntp?format=json`
   - Получить: `GET /ISAPI/System/time/ntp?format=json`

3. **Настроить параметры NTP-сервера** (IP-адрес NTP-сервера):
   - Capability: `GET /ISAPI/System/time/NTPService/capabilitis?format=json`
   - Настроить: `PUT /ISAPI/System/time/NTPService?format=json`
   - Получить: `GET /ISAPI/System/time/NTPService?format=json`

4. **Синхронизировать информацию NTP-сервиса устройства с другими устройствами** (например, с камерой):
   - Capability: `GET /ISAPI/System/time/SyncDeviceNTPInfoToCamera/capabilities?format=json`
   - Синхронизировать: `PUT /ISAPI/System/time/SyncDeviceNTPInfoToCamera?format=json`
   - Получить прогресс: `GET /ISAPI/System/time/SyncDeviceNTPInfoToCamera/Progress?format=json`
   - Поиск результатов: `POST /ISAPI/System/time/SyncDeviceNTPInfoToCamera/SearchResult?format=json`

---

## 5.5 Device Upgrade

### 5.5.1 Introduction to the Function

Платформа, клиентское ПО или веб-клиент в LAN обновляет устройства через ISAPI.

### 5.5.2 API Calling Flow

1. **Обновить устройства:**
   `POST /ISAPI/System/updateFirmware`

2. **Получить прогресс обновления устройства:**
   `GET /ISAPI/System/upgradeStatus`

3. **Перезагрузить устройства:**
   `PUT /ISAPI/System/reboot`

---

## 5.6 Mutually Exclusive Functions

### 5.6.1 Introduction to the Function

Некоторые функции взаимоисключающи из-за производительности устройства (например, функции A и B не могут работать одновременно — разрешена только одна из них).

### 5.6.2 API Calling Flow

Три API для интеграции взаимоисключающих функций:

1. **Получить информацию о взаимоисключающих функциях:**
   `GET /ISAPI/System/mutexFunction/capabilities?format=json`
   Получить список существующих взаимоисключающих функций, поддерживаемых устройством.

   > **Примечание:** NVR-устройства поддерживают настройку только эксклюзивной функции `perimeter` (периметровая защита) и **не** поддерживают `linedetection` (пересечение линии), `fielddetection` (обнаружение вторжения), `regionEntrance` (вход в зону) или `regionExiting` (выход из зоны).

2. **Найти функции, взаимоисключающие с конкретной функцией:**
   `POST /ISAPI/System/mutexFunction?format=json`
   На основе списка из шага 1, поиск статуса взаимного исключения конкретной функции — нужно ли изменить настройки и отключить взаимоисключающую функцию.

3. **Получить информацию о взаимном исключении при возникновении ошибки функции устройства:**
   `GET /ISAPI/System/mutexFunctionErrorMsg`
   После получения кода ошибки можно вызвать этот API для получения текущих взаимоисключающих функций.

---

## 5.7 Remote Online Upgrade Based on The EZ2.0

### 5.7.1 Introduction to the Function

Учитывая, что устройство подключено к EZ через протокол EZ 2.0, решение EZ OTA upgrade не поддерживается. Это решение применимо для обновления до указанной версии.

### 5.7.2 API Calling Flow

Схема потока (User → APP → SaaS → EZ Cloud → Device):

1. **Найти firmware ID устройства:**
   `GET /ISAPI/System/firmwareCodeV2`

2. **Найти информацию об обновлении устройства по его firmware ID.** Если есть доступная новая версия, применить задачу обновления к устройству:
   `POST /ISAPI/System/onlineUpgrade/task?format=json`
   Можно указать устройство для обновления (например, NVR) или под-устройство (например, IPC) через узел `<channel>`.

3. **Во время обновления устройства получать прогресс обновления в реальном времени на платформе:**
   `GET /ISAPI/System/onlineUpgrade/status`

4. После завершения обновления устройство загружает `"onlineUpgradeStatus"` и автоматически перезагружается.

5. После завершения обновления и перезагрузки можно получить последнюю информацию о версии устройства:
   - Устройство (например, NVR): `GET /ISAPI/System/deviceInfo`
   - Под-устройство (например, IPC): `GET /ISAPI/ContentMgmt/InputProxy/channels?security=<security>&iv=<iv>`

---

## 5.8 Remote Online Upgrade Based on the WEB Client

### 5.8.1 Introduction to the Function

Это решение применимо для удалённого онлайн-обновления устройств и под-устройств, подключённых к веб-клиенту.

### 5.8.2 API Calling Flow

1. **Получить возможность онлайн-обновления устройства:**
   `GET /ISAPI/System/onlineUpgrade/capabilities`

2. **Вручную запустить проверку онлайн-обновления устройства:**
   `POST /ISAPI/System/onlineUpgrade/PatrolInspection?format=json`
   После включения устройство ищет доступную новую версию.

3. **Во время проверки веб-клиент получает прогресс проверки в реальном времени:**
   `GET /ISAPI/System/onlineUpgrade/PatrolInspection/Status?format=json`

4. **После завершения проверки устройства искать информацию об обновлении устройства и под-устройств:**
   `GET /ISAPI/System/onlineUpgrade/SearchDevInfo?format=json`

5. **Применить задачу обновления:**
   `PUT /ISAPI/System/onlineUpgrade/upgrade?type=<type>&id=<indexID>&channelID=<channelID>`
   Можно обновить конкретное устройство через узел `<channelID>` в URL. Указать обновление под-устройства через `<type>`.

6. **Искать статус онлайн-обновления во время обновления:**
   `GET /ISAPI/System/onlineUpgrade/SearchStatus?format=json`

7. **Отменить обновление во время обновления:**
   `PUT /ISAPI/System/onlineUpgrade/CancelUpgrade?format=json`

8. **После завершения обновления и перезагрузки получить последнюю информацию о версии устройства:**
   - Устройство (NVR): `GET /ISAPI/System/deviceInfo`
   - Под-устройство (IPC): `GET /ISAPI/ContentMgmt/InputProxy/channels?security=<security>&iv=<iv>`

---

## 5.9 Sub-device Batch Upgrade

### 5.9.1 Introduction to the Function

- **Sub-device Batch Upgrade (Single Task):** применимо для обновления нескольких под-устройств одним пакетом обновления. Сценарий применения: когда UWB positioning anchor подключён к веб, обновление нескольких меток (под-устройств) через движок позиционирования (шлюз), с одним пакетом обновления.

- **Management of Sub-device Batch Upgrade Tasks:** существует множество типов под-устройств (например, LoRa nodes) с медленным процессом обновления, разным моделям LoRa nodes на площадке также требуются разные пакеты обновления. Поэтому необходима поддержка создания нескольких задач обновления одновременно, поручая обновление устройствам, для повышения практичности пакетного обновления под-устройств.

### 5.9.2 API Calling Flow

**Sub-device Batch Upgrade (Single Task):**

- Получить возможность устройства: `/ISAPI/System/capabilities`
  - Если узел `isSupportBulkUpgradeChildDevice` существует и `true` — устройство поддерживает функцию.
  - Если узел `isSupportSearchBulkUpgradeChildDeviceProgress` существует и `true` — устройство поддерживает получение прогресса пакетного обновления под-устройств.

- Пакетное обновление под-устройств: `POST /ISAPI/System/BulkUpgradeChildDeviceList?format=json`
- Поиск прогресса пакетного обновления под-устройств: `POST /ISAPI/System/BulkUpgradeChildDeviceList/Search?format=json`

**Sub-device Batch Upgrade Task Management:**

Получить системные возможности устройства `/ISAPI/System/capabilities`:
- `isSupportBulkUpgradeChildDevice` = `true` — поддерживается пакетное обновление под-устройств
- `isSupportSearchBulkUpgradeChildDeviceProgress` = `true` — поддерживается поиск прогресса пакетного обновления
- `isSupportSearchBulkUpgradeChildDeviceTask` = `true` — поддерживается поиск задач пакетного обновления
- `isSupportModifyBulkUpgradeChildDeviceTask` = `true` — поддерживается редактирование задач пакетного обновления
- `isSupportDeleteBulkUpgradeChildDeviceTask` = `true` — поддерживается удаление задач пакетного обновления

- Получить capability пакетного обновления под-устройства: `GET /ISAPI/System/BulkUpgradeChildDevice/capabilities?format=json`
- Пакетное обновление под-устройств: `POST /ISAPI/System/BulkUpgradeChildDeviceList?format=json`
- Поиск задач пакетного обновления под-устройств: `POST /ISAPI/System/ModifyBulkUpgradeChildDeviceTask?format=json`
- Редактирование задач пакетного обновления под-устройств: `PUT /ISAPI/System/ModifyBulkUpgradeChildDeviceTask?format=json`
- Удаление задач пакетного обновления под-устройств: `PUT /ISAPI/System/DeleteBulkUpgradeChildDeviceTask?format=json`

> **Примечание:**
> 1. Два метода пакетного обновления дочерних устройств используют один и тот же API: `POST /ISAPI/System/BulkUpgradeChildDeviceList?format=json`. Если `BulkUpgradeChildDeviceListCap.taskID` возвращён в `GET /ISAPI/System/BulkUpgradeChildDevice/capabilities?format=json` — это означает, что метод task поддерживается в обновлении под-устройств.
> 2. Для определения, какие под-устройства можно обновить, используйте API `POST /ISAPI/IoTGateway/Childmanage/SearchChild?format=json`. Под-устройства с тегом `isUpgradable` и значением `true` указывают, что под-устройства поддерживают обновления.

---

## 5.10 Upgrade Based on Interactive Tools Local Deployment

### 5.10.1 Introduction to the Function

Это решение применимо для обновления устройств и под-устройств, подключённых через ISAPI. Если устройство подключено по протоколам ISAPI, требуется настроить HTTP(s)-сервис для хранения пакета обновления устройства и генерации URL для скачивания пакета обновления. Если устройство подключено через HCNetSDK — реализация обновления устройства через передачу ISAPI.

### 5.10.2 API Calling Flow

Схема (SWMS/EZ Cloud → Delivery Tool → Device):

1. **Найти firmware ID устройства:**
   `GET /ISAPI/System/firmwareCodeV2`

2. **Найти информацию об обновлении устройства по firmware ID** на SWMS/EZ Cloud, скачать пакет обновления в локальное хранилище, применить задачу обновления к устройству:
   `POST /ISAPI/System/onlineUpgrade/task?format=json`
   Можно указать устройство (NVR) или под-устройство (камера) через узел `<channel>`.

3. **Во время обновления получать прогресс обновления в реальном времени:**
   `GET /ISAPI/System/onlineUpgrade/status`

4. После завершения обновления устройство загружает `"onlineUpgradeStatus"` (статус обновления) и автоматически перезагружается.

5. После перезагрузки устройства получить последнюю информацию о версии устройства:
   - Устройство (NVR): `GET /ISAPI/System/deviceInfo`
   - Под-устройство (IPC): `GET /ISAPI/ContentMgmt/InputProxy/channels?security=<security>&iv=<iv>`

---

## 5.11 Upgrade Based on Platform Local Deployment

### 5.11.1 Introduction to the Function

Это решение применимо для обновления устройств и под-устройств, подключённых через **ISAPI** и **ISUP**. При ISAPI требуется настроить HTTP(s)-сервис или передать бинарные файлы пакета обновления для хранения пакета обновления и генерации URL скачивания. При ISUP требуется настроить FTP-сервис для хранения пакета обновления и генерации URL скачивания. Если устройство подключено через протоколы HCNetSDK — реализация обновления через передачу ISAPI.

### 5.11.2 API Calling Flow

Схема (User → IoT Platform → DAC → Device):

1. **Найти firmware ID устройства на платформе:**
   `GET /ISAPI/System/firmwareCodeV2`

2. **Найти информацию об обновлении устройства в DAC по firmware ID устройства на платформе.** Если есть доступная новая версия, DAC запускает задачу обновления и применяет её к устройству:
   `POST /ISAPI/System/onlineUpgrade/task?format=json`
   Можно указать устройство (NVR) или под-устройство (IPC) через узел `<channel>`.

3. **Во время обновления получать прогресс обновления в реальном времени на платформе:**
   `GET /ISAPI/System/onlineUpgrade/status`

4. После завершения обновления устройства устройство загружает `"onlineUpgradeStatus"` (статус обновления) и перезагружается автоматически.

5. После завершения обновления и перезагрузки получить последнюю информацию о версии устройства на платформе:
   - Устройство (NVR): `GET /ISAPI/System/deviceInfo`
   - Под-устройство (IPC): `GET /ISAPI/ContentMgmt/InputProxy/channels?security=<security>&iv=<iv>`

---

## 6. Network Configuration

### 6.1 Listening Service

#### 6.1.1 Introduction to the Function

При возникновении события устройство создаёт соединение с клиентом и загружает информацию тревоги. Одновременно listening host получает данные от устройства. IP-адрес и номер порта listening host должны быть настроены для устройства. HTTP listening service поддерживает подписку на конкретные события при добавлении или редактировании listening host — тогда будут загружены только указанные события *(в настоящее время недоступно для устройства)*.

#### 6.1.2 API Calling Flow

##### 6.1.2.1 Listening Service

1. **Check whether the device supports configuring listening host parameters:**
   `GET /ISAPI/Event/notification/httpHosts/capabilities`
   Если узел `<HttpHostNotificationCap>` в ответе `true` — устройство поддерживает конфигурацию.

2. **Configure the parameters of the listening host:**
   - Все хосты: `PUT /ISAPI/Event/notification/httpHosts?security=<security>&iv=<iv>`
   - Получить все: `GET /ISAPI/Event/notification/httpHosts?security=<security>&iv=<iv>`
   - Один хост: `PUT /ISAPI/Event/notification/httpHosts/<hostID>?security=<security>&iv=<iv>`
   - Получить один: `GET /ISAPI/Event/notification/httpHosts/<hostID>?security=<security>&iv=<iv>`

3. **Enable the listening service:** пользователь должен включить listening service listening host.

4. **(Опционально) Test the listening service:**
   `POST /ISAPI/Event/notification/httpHosts/<hostID>/test`

5. **The listening host receives event information from the device.** См. **Event Message Grammar**.

> Примечание: также можно настроить параметры listening, такие как timeout.

##### 6.1.2.2 Event Message Grammar

При возникновении события/тревоги в режиме listening, информация может передаваться **с** и **без** бинарных данных (например, изображений).

**1. Без бинарных данных:**

`Content-Type` обычно `application/xml` или `application/json`:

```
POST Request_URI HTTP/1.1
Host: data_gateway_ip:port
Accept-Language: zh-cn
Date: YourDate
Content-Type: application/xml;
Content-Length: text_length
Connection: keep-alive

<EventNotificationAlert/>
```

Ответ Listening Host:
```
HTTP/1.1 200 OK
Content-Length: 0
Connection: keep-alive
```

**Примечания:**
1. `Content-Length` обязателен, значение `0`.
2. `Connection` рекомендуется `keep-alive` для уменьшения использования портов.

**2. С бинарными данными:**

Формат — HTTP form (`multipart/form-data`). `Content-Type` — `multipart/form-data, boundary=<frontier>`. См. RFC 1867.

```
POST Request_URI HTTP/1.1
Host: device_ip:port
Accept-Language: zh-cn
Date: YourDate
Content-Type: multipart/form-data;boundary=<frontier>
Content-Length: text_length
Connection: keep-alive

--<frontier>
Content-Disposition: form-data; name="Event_Type"
Content-Type: text/xml

<EventNotificationAlert/>
--<frontier>
Content-Disposition: form-data; name="Picture_Name"
Content-Length: image_length
Content-Type: image/jpeg

[picture data]
--<frontier>--
```

Ответ Listening Host:
```
HTTP/1.1 200 OK
Content-Length: 0
Connection: keep-alive
```

**Ключевые слова:**

| keyword | example | description |
|---|---|---|
| Content-Type | `multipart/form-data; boundary=frontier` | Тип содержимого — данные в form-формате |
| boundary | `frontier` | Разделитель: `--boundary` — начало, `--boundary--` — конец |
| Content-Disposition | `form-data; name="Picture_Name";` | Описание содержимого |
| filename | `"Picture_Name"` | Имя файла |
| Content-Length | `10` | Длина, от `\r\n` до следующего `--boundary` |

### 6.1.3 Exception Handling — Error Codes

| statusCode | statusString | subStatusCode | errorCode | errorMsg | Description | Remarks |
|---|---|---|---|---|---|---|
| 6 | Invalid Content | eventNotSupport | `0x60001024` | | Event subscription is not supported | |

---

*Продолжение см. в файле `ISAPI_Controllers_Value_Series_part2.md` (раздел 7 — Access Control General).*
