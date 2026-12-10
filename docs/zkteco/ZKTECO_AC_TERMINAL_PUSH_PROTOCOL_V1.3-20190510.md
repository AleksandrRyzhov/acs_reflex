CommunicationProtocolof
AccessControl
| (AI AC        | PUSH      |          | SDK)      |
| ------------- | --------- | -------- | --------- |
| Version:      | V1.3Date: |          | May. 2019 |
| Push Protocol |           | Version: | V3.1.1    |

Copyright
©ZKTECOCO.,LTD.2018.Allrightsreserved.
Thisdocumentmaynotbereproduced,disseminatedorrepublishedinanyformwithoutthepriorwritten
permissionofZKTECO.
TheSDKandtheSoftwareDevelopmentLicenseAgreementdefinethecopyrightinstructionsforuseof
thisdevelopmentkitwithZKTeco.Ifyoudonotagreetothefollowingagreement,pleasereturnthe
purchasedproducttotheplacewhereyoupurchaseditimmediately.
License
YoucanonlycopyonecopyofthisSDKrelatedsoftware(includingalldynamiclibrariesandjarsunderlibs
andrelatedroutines).ThecontentsofthisSDKrelatedsoftwareandmanualsmaynotbeintheoriginal
formoranyofthemwithoutthewrittenpermissionofZKTeco.Theformisreproducedorreproducedby
paper,electronicorothermeans.
Trademark
ZKTecoisaregisteredtrademarkofZKTecoco.,LTD.Othertrademarksinvolvedinthismanualareowned
bytheirrespectiveowners.
Releasehistory
| Date | Version |        | Describe         |               | Note |
| ---- | ------- | ------ | ---------------- | ------------- | ---- |
|      |         | 1. Add | device parameter | push protocol |      |
2019/05/10
V1.3
|     |     | 1. Add    | obtain、query    | the comparison |     |
| --- | --- | --------- | --------------- | -------------- | --- |
|     |     | photo     | protocol        |                |     |
|     |     | 2. Modify | document format | and some       |     |
errors
| 2019/02/19 V1.2 |     |     |     |     |     |
| --------------- | --- | --- | --- | --- | --- |

Add2newprotocolsforcommunication
encryption:
① Exchangepublickeyprotocol
② Exchangefactorsprotocol
| 2018/10/10 | V1.1 | 2.Supportforcommunicationencryption |
| ---------- | ---- | ----------------------------------- |
versionspecification:
① AttendancePUSH：3.1.1andabove
3.Detaildescriptionofcommunication
encryptionsee（appendix16）
| 2018/8/29 | V1.0            | 1.Addarelatedprotocoloflightvisibleface |
| --------- | --------------- | --------------------------------------- |
| 2018/4/16 | Thefirstversion |                                         |
Contacts
Email:sales@zkteco.com
Foradditionalofficesaroundtheworld,seewww.zkteco.comcorporateoffices.

Content
1.Abstract..............................................................................................................................................................1
2.Features.............................................................................................................................................................2
3.Encoding............................................................................................................................................................2
4.IntroductionofHTTPProtocol..........................................................................................................................3
5.Definitions..........................................................................................................................................................4
6.Functions...........................................................................................................................................................5
7.Process...............................................................................................................................................................6
7.1InitializationInformationExchange.......................................................................................................6
7.2ExchangePublicKey(theoccasionthatsupportcommunicationencryption)....................................9
7.3ExchangeFactor(theoccasionthatsupportcommunicationencryption)..........................................11
7.4Registration...........................................................................................................................................12
7.5DownloadCongfigurationParameter...................................................................................................17
8.Authorization..................................................................................................................................................21
9.Heartbeat........................................................................................................................................................24
10.Uploading......................................................................................................................................................26
10.1Uploadingmethod..............................................................................................................................26
10.2Uploadrealtimeevent.......................................................................................................................26
10.3Realtimestatusuploading.................................................................................................................28
10.4Uploadingthereturnresultofthecommand....................................................................................29
10.5Uploadinguserinformation................................................................................................................31
10.6UploadingIdentificationInformation.................................................................................................33
10.7UploadingFingerprintTemplate.........................................................................................................37
10.8UploadingComparisonPhoto............................................................................................................40
10.9UploadingCapturedPhotos...............................................................................................................42
10.10Uploadinguserphoto.......................................................................................................................44
10.11UploadingIntegrationTemplate......................................................................................................46
11.Downloading..................................................................................................................................................50
11.1Downloadcachecommand.................................................................................................................50
12.Detaileddescriptionofservercommands...................................................................................................52
12.1DATAcommand..................................................................................................................................52
12.1.1UPDATEsubcommand............................................................................................................52
12.1.2DELETESubCommand...........................................................................................................83
12.1.3COUNTSubCommand..........................................................................................................104
12.1.4QUERYSubCommand..........................................................................................................106
12.2ACCOUNT.........................................................................................................................................114
12.2.1Integratedmachine................................................................................................................114
12.2.2Controller................................................................................................................................116
12.3TestHostcommand..........................................................................................................................118
12.4CONTROLDEVICEControlCommand.............................................................................................118
12.4.1UPGRADE...............................................................................................................................120
12.5Configuration.....................................................................................................................................123
12.5.1SETOPTIONS.........................................................................................................................123
12.5.2GETOPTIONS........................................................................................................................125
13.BackgroundVerification.............................................................................................................................129
14.Appendix.......................................................................................................................................................131
Appendix1Commandreturnvaluedescription.......................................................................................131
Appendix2RealEventDescription..........................................................................................................132
Appendix3Descriptionofverificationmethodcode..............................................................................136
Appendix4.................................................................................................................................................137
Appendix5................................................................................................................................................139

Appendix6................................................................................................................................................139
Appendix7................................................................................................................................................140
Appendix8................................................................................................................................................141
Appendix9................................................................................................................................................142
Appendix10...............................................................................................................................................143
Appendix11...............................................................................................................................................144
Appendix12..............................................................................................................................................144
Appendix13RuleofProtocolVersion......................................................................................................145
Appendix14..............................................................................................................................................146
Appendix15...............................................................................................................................................147
Appendix16..............................................................................................................................................149

1. Abstract
ThePushprotocolisadataprotocolwhichisdefinedbasedontheHyperTextTransmission
Protocol(HTTP).EstablishedonaTCP/IPconnection,thePushprotocolisapplicabletothedata
interchangebetweenaserverandaZKattendancemachineoraZKaccesscontrolmachine,and
definesthetransmissionformatsofdata(includinguserinformation,biologicalrecognitiontemplates,
andattendancerecords)andthecommandformatforcontrolequipmenttemplates,andattendance
records,etc)andthecommandformatforcontrolequipment.Currently,ZKsupportsserverssuchas
WDMS,ZKECO,ZKNET,ZKBioSecurity3.0andsoon,andthethird-partyserverssuchastheESSL
fromIndia.
1

2.Features
•Activeuploadingofnewdata
•Theclientinitiatesallbehaviorssuchasdatauploading、commandsissuedbytheserver,andsoon.
3.Encoding
MostofthedatathathavebeentransferedintheprotocolareASCIIcharacters,butindividualfields
involvecoding,forexample,theusername,thereforethefollowingrulesaremadeforthedataofthistype.
•ForChinesedata,theGB2312encodingisused.
•Forotherlanguages,theUTF-8encodingisused.
Currently,thefollowingdatainvolvesinthisencoding:
•Usernameinuserinformationtable
2

4.Introduction of HTTP Protocol
SincethePushprotocolisadataprotocoldefinedbasedontheHTTPprotocol,abriefintroductionabout
theHTTPisgivenhereby.Skipthispartifyouarealreadyfamiliarwithit.
TheHTTPprotocolisarequest\responseprotocol.Theformatofarequestsentbyaclienttoaserverisa
requestmethod,aURIandaprotocolversionnumber,andthenaMIMI-likemessagecontainingmodifiers,
clientinformationandapossiblemessagebody.Thestatuslinecontainstheprotocolversionnumberofthe
messageandasucesscodeorerrorcpde.Thefollowingisanexample.
Arequestfromtheclient:
GEThttp://113.108.97.187:8081/iclock/accounts/login/?next=/iclock/data/iclock/HTTP/1.1
User-Agent:Fiddler
Host:113.108.97.187:8081
Aresponsefromtheserver:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Date:Fri,10Jul201503:53:16GMT
Content-Type:text/html;charset=utf-8
Transfer-Encoding:chunked
Connection:close
Content-Language:en
Expires:Fri,10Jul201503:53:16GMT
Vary:Cookie,Accept-Language
Last-Modified:Fri,10Jul201503:53:16GMT
ETag:"c487be9e924810a8c2e293dd7f5b0ab4"
Pragma:no-cache
Cache-Control:no-store
Set-Cookie:csrftoken=60fb55cedf203c197765688ca2d7bf9e;Max-Age=31449600;Path=/
Set-Cookie:sessionid=06d37fdc8f36490c701af2253af79f4a;Path=/
0
TheHTTPcommunicationusuallyhappenedonTCP/IPconnection.ThedefaultportisTCP80,butother
portcanbealsoused.However,theHTTPprotocolmightbealsoimplementedinotherprotocols.Only
reliabletransmissionisexpectedfromtheHTTP(note:HTTPisusuallyestablishedonatransportlayer
protocol),therefore,anyprotocolprovidingsuchguaranteecanbeused.
3

5.Definitions
Inthisdocument,theformatofdefinitionreferenceis:${ServerIP}
 ServerIP:TheIPaddressoftheserver
 ServerPort:Aportoftheserver
 XXX:Anunknownvalue
 Value1\Value2\Value3……\Valuen：value1\value2\value3……valuen
 Required:Mandatory
 Optional：Selectable
 SerialNumber:serialnumber(itcanbeformedbycharacters,numbers,orcombinationofcharacters&
numbers)
 NUL：null（\0）
 SP:Aspace
 LF:Alinebreak(\n)
 CR:Anenter(\r)
 HT:Atabcharacter(\t)
 DataRecord:Adatarecord
 CmdRecord:Acommandrecord
 CmdID:TheIDofacommand
 CmdDesc:Commanddescription
 Reserved:Areservedfield
 BinaryData:Abinarydataflow
 Base64Data：Base64dataflow
 TableName:Nameofadatatable
 Key:AKey
 Value:AValue
 FilePath:PathofaFile
 URL:Locationoftheresource
 Cond:Condition
4

6.Functions
DescribethefunctionsupportedbyPushprotocolfromtheviewofaclient.
 InitializingInformationExchange
 Dataupload
 Datadownload
 Detaildescriptionofthecommandfromserver
 Appendix
5

7.Process
UsetheclientsandserversofPushprotocol,mustusetheinitialinformationexchangethatstartfromthe
clientsfirst,aftersuccessfullyrequestedotherfunctioncanbeused.Forexample,uploaddata,obtainserver
command,uploadinformationofupdateandreplyservercommand,etc.Thesefunctionshavenonecessary
order.Itdependonthedevelopmentoftheclientapplicationasthefollowingpictureshowed.
7.1 Initialization Information Exchange
Theclientinitiatesarequesttoandsendscorrespondingconfigurationinformationtotheserver,andthe
serverrepliestotheclientwithcorrespondingconfigurationinformationafterreceivingtherequest.Ifthe
requestisinitiatedbyaregistereddevice,theserverreturntheregisteredcodeandserverconfiguration
6

parameterandfinishtheconnectionprocess.Iftherequestisinitiatedbyanunregistereddevice,theclients
needtoresendaregisteredrequestandsendtheparameterofthedevicetothedeviceatthesametime.
Aftersuccessfullyregistered,theserverreturntheregistercode,thentheclientsendrequestofdownload
serverconfigurationparameteragain,andaftertheclientobtainthecorrespondingconfigurationparameter,
theinformationexchangeissucessed.Moredetailshownasbelow:
Connectionrequestofclient
Application:
Whenthereisnoconnectionbetweendeviceandsoftware,initiatearequesttoconnectthem.
Themessageformatofclientconnectionrequest:(Compatibilitywitholdprotocols)
GET/iclock/cdata?SN=$(SerialNumber)&pushver=${XXX}&options=all&${XXX}=${XXX}HTTP/1.1
Host:${ServerIP}:${ServerPort}
……
Annotation:
HTTPrequestmethod:GETmethod
URI:/iclock/cdata
HTTPprotocolversion：1.1
Clientconfigurationinformation：
SN：${Required}serialnumberofclient(nomoredescriptionofthesamecontentbelow)
pushver：${Optional}thelastestpushprotocolversionofcurrentdevice,moredetailin[appendix13]
options：${Required}obtainingserverconfigurationparameters,andonlythevalue“all”isavailablecurrently
Hostheaderfield：${Required}(nomoredescriptionofthesamecontentbelow）
Otherheaderfield：${Optional}
Ifthedeviceisalreadyregistered,thenextstepistoinitiatearequestofdownloadingconfigurationparameter.Ifthedeviceis
notregisteredyet,thentheregisterrequestneedstobeinitiated.Aftertheregistration,initiatetherequestofdownload
configurationparameter.(Currentlyeverytimewhenthereisaconnectionbetweenclients,aregistrationneedstobeinitiated)
${XXX}:onlywhensettingtheparameterinthedevice,thisonecanbepushed.Forexample,DeviceType。
Normalresponseformatofserverwhenthedevicedidnotretgistered:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
7

OK
Normalresponseformatwhenthedeviceisregistered:
HTTP/1.1200OK
Server:${XXX}
Content-Length:${XXX}
Date:${XXX}
……
registry=ok
RegistryCode=${XXX}
ServerVersion=${XXX}
ServerName=${XXX}
PushProtVer=${XXX}
ErrorDelay=${XXX}
RequestDelay=${XXX}
TransTimes=${XXX}
TransInterval=${XXX}
TransTables=${XXX}
Realtime=${XXX}
SessionID=${XXX}
TimeoutSec=${XXX}
Annotation：
registry： OKmeansthedeviceisregistered
RegistryCode:Servergeneratesrandomnumbers,maximum32bytes。
ServerVersion:Serverversion
ServerName:Servername
PushProtVer:theprotocolversionthatserverdevelopmentbasedon,moredetailsin[appendix13].
ErrorDelay:Intervaltimebetweenclientsreconnectingwithserverafternetworkfailure(second).Itisrecommendedtosetthe
intervaltimeas30-300seconds,iftheclientisnotconfigured,thedefaultvalueofthisintervaltimeis30senconds.
RequestDelay:theintervaltimebetweentheclientobtainthecommandrequests(second),iftheclientisnotconfigured,the
defaultvalueofthisintervaltimeis30senconds.
TransTimes:Timelychecktimepointsfornewdatatransfer,ifthetimepointisnotconfigured,thedefaultvalueis“12:30;14:30”
TransInterval:checktheintervalofnewdatatransfertime(minute),ifnoconfiguration,defaulttobe2minutes
TransTables:thenewdataandtheuploadingdataneedtobechecked,defaulttobe"UserTransaction",andtheuserrecords
andaccesscontrolrecordneedtobeuploadedautomaticly.
Realtime:iftheclienttransfernewdatarealtime.1meansthereisnewdatatransferredtotheserver,0meansdatatransfertime
asTransTimesandTransIntervaltime.Whethertheclienttransfernewdatainrealtimeornot,1meansnewdataistransfered
totheserver,0meansnewdataistransferredasTransTimesandTransIntervaltime,ifthereisnoconfigurationoftheclient,
thedefaultvalueis1.
SessionID:PUSHcommunicationsessionID,fromnowon,therequestcommandofdevicewillneedthisfieldtocalculatenew
Token
8

TimeoutSec:setthenetworkovertimerange,ifnot,clienttimedefaulttobe10seconds.
Ifthedeviceisregistered,thesoftwarewillandmustreturntoregistry,RegistryCode,ifnot,donotreturntoregistry,
RegistryCode.
HTTPStatusline:usestandardHTTPprotocoldefinition
HTTPreponseheaderfield:
Dateheaderfield：${Required}usethisheaderfieldtosynchronizationservertime,andusetheGMTtimeformat,likeDate:
Fri,03Jul201506:53:01GMT
Content-Lengthheaderfield:accordingtoHTTP1.1protocol,usethereponseentityofthisheaderfieldtospecifythe
lengthofthedata.Ifthesizeoftherespondingentityisuncertain,Transfer-Encoding:chunked，Content-Lengthand
Transfer-Encodingarealsosupported.AllheaderfieldsarethestandarddefinitionofHTTPprotocol,nomoredescriptions
here.
Annotation：
Clientrequesttoconnect：
GET/iclock/cdata?SN=3383154200002&pushver=3.0.1&options=allHTTP/1.1
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Normalreponseofserverwhendevicedidnotregistered：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:2
Date:Mon,09Jan201702:20:19GMT
OK
7.2 Exchange Public Key (the occasion that support
communication encryption)
Application:
Thedevicepushthepublickeyofdevice,receivetheserverpublickeythatreturnedfromtheserver.
Requestmessageoftheclient:
POST/iclock/exchange?SN=$(SerialNumber)&type=publickey
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
9

PublicKey=${XXX}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/exchange
HTTPprotocolversion:1.1
Hostheaderfield:${Required}
Otherheaderfield:${Optional}
PublicKey:Callthedevicepublickeythatreturnedfromtheencryptionlibrary.
Reponseoftheserver：
HTTP/1.1200OK
Server:${XXX}
Set-Cookie:${XXX};Path=/;HttpOnly
Content-Type:application/push;charset=UTF-8
Content-Length:${XXX}
Date:${XXX}
PublicKey=${XXX}
Annotation:
PublicKey:serverpublickeythatreturnedfromtheserver.
Forexample:
Requestmessageoftheclient:
POST/iclock/exchange?SN=ODG7030067031100001&type=publickeyHTTP/1.1
Cookie:token=e6bc9a9c2f9ce675e3548d5aeda2777e
Host:192.168.52.44:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:3580
PublicKey=DMCtR13RwiGI4M9TRn/3xEmkddz2lqoZR7zUrOMhOc3FLvhLtpIWs3REOSaKT4A9WO0ONt3V+mVb0W3Ka3NeCT
WLjf9LplV1EyJIoZwXspGroPMTEWitLE+LLsrO1r47OQRr62j5YSViUDKgzLVCvEek2iJ+3D181Z3qxV7a7WIoQ9DUGiPaU8gml4c
10

miyqQimxIQ1wwMcMpcIFOIsSx7UjCG+D41dM/vh5UZxrQwn7IiMOmNdFXlB+TOjaJ+4K/n3TDjubrbebqx6H2+nErH1mBuCCSNI
Kfwc5earkNfXPuqgBNGqCFJojgcQiOySquaq2DFXdUwYBLIURDnBLf+TtoSh4=
Reponseoftheserver:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:590
Date:Mon,10Sep201810:10:55GMT
PublicKey=DMCvFlzRwiGI4M9TRn/3xEmkddz2lqoZR7zUrOMhOc3FLvhLtpIYu3ZMNSeKVLcZUv4iHNnxzl9B8SfuVSxXAwyijYAj
6Wg4YyxTj4stv4K7q54sUCikb1CbQ/H0m9QZGyhM1WjrHhppXT/CsOAquEy/2gxfrSt3nai38Hb/8QoTHvnXJR2EVpcY6u47jBeGiX
M3ZUQgCtcdB7JBXsOr71XWEsLX1fIC3GofGCy0g0bUkumWJfNKwBWfWzb95o6klDi8uP/wU+DS1uLs1VcCN0WNtX+DCajyzcYv
ecR8cgbs0F1QfMmiRr/dYAOkwF/bSMyuLkd+o6FmLBAh9keFtgkFa+PC5RlFGrmxpJx4lMoLfaNqUNwyAuRdKezvYBDUrRhGwg
two/BRGUoWCeOB4YP/gHHGro0M8f3/HlSqliuT55Xks/Btp1tpfO/OeJjELUA9Yu0o4TQlnM19PuOGsYhipM9NeGGexKjtotHotLT
4Ccso04nAf7TltDavoPvVGJGiDbnN7l8wsUCsqcCRsiKhpmON2waLjdFa8PNJ62N6Dl6QRPKn9XLnIDFdtKSq5Vgn
7.3 Exchange Factor (the occasion that support
communication encryption)
Application：
Thedevicepushsthesefactors,andreceivetheserverfactorsthatreturnfromserver.
Clientrequestmessage:
POST/iclock/exchange?SN=$(SerialNumber)&type=factors
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
Factors=${XXX}
Anotation:
HTTPrequestmethod:POSTmethod
URI:/iclock/exchange
HTTPprotocolversion:1.1
Hostheaderfield:${Required}
Otherheaderfield:${Optional}
Factors:InvokethedevicefactorreturnedfromtheencryptedLibrary.
Reponseoftheserver:
HTTP/1.1200OK
11

Server:${XXX}
Set-Cookie:${XXX};Path=/;HttpOnly
Content-Type:application/push;charset=UTF-8
Content-Length:${XXX}
Date:${XXX}
Factors=${XXX}
Note:
Factors:Theserverfactorsthatreturnfromserver.
Forexample:
Requestmessageofclient:
POST/iclock/exchange?SN=ODG7030067031100001&type=factorsHTTP/1.1
Cookie:token=e6bc9a9c2f9ce675e3548d5aeda2777e
Host:192.168.52.44:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:352
Factors=D/VtnItwfRAbVfyAJku6jKdobqCUIz2eTJ0yXIwI8ZMi5wSylQePPhVDGQvrppcssZ/zgX6qAWSKUXVlGRXNQ6kBk7+Kc6
SaI090cvvMeLHCc1h69TIsbfkMtLGd1npscnDmmOoC19qqIbtTha9zNHmf38dHDkGZf3vLv/I8iwqV3RAX7MalBW4M+kYvbdYNg
zR5kqcG+wTZOet5QAf/8YoRg7qZmnkAG6sAYALQotTfwQcjGUCtVoJONw8WshzkpdzgNsoo7UtYEmmhbEPHtqgaDN5OLexo
E9u6Ip3gMd+V2hf70rs+mVUYR6frkEKe/6rA+oIdguhb2lp6HnwfNQ==
Reponseoftheserver:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:180
Date:Mon,10Sep201810:10:55GMT
Factors=XQ10e0WiFtslJW5ob221T/WCK42GXGP6mmiBB9yB93rD3CxlKZo3mavyqfTKFxtCn8AtkxL7MH4UeRvRnFTrv3Q4kKaY
ndiiphuvxOGQxrzcGGjH0sRzgPcTtAQu0U7A8vg2sMzZOxokqLuDVE5nlsx1/1V46wTK+oNU9q8fgKM=
7.4 Registration
Application:
Aftertheclientsendtheconnectrequest,ifthereisnoregistrationcodereturned(thatmeansnoregistrationofthisclient),the
registrationrequestneedtobesendbytheclienttoregisterthedevice.
12

Requestmessageofclient：
POST/iclock/registry?SN=$(SerialNumber)HTTP/1.1
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
DeviceType=acc,~DeviceName=${XXX},FirmVer=${XXX},PushVersion=${XXX},MAC=$(XXX),CommType=$(XXX),MaxPackageSi
ze=${XXX},LockCount=${XXX},ReaderCount=${XXX},AuxInCount=${XXX},AuxOutCount=${XXX},MachineType=${XXX},~IsOnlyR
FMachine=${XXX},~MaxUserCount=${XXX},~MaxAttLogCount=${XXX},~MaxUserFingerCount=${XXX},MThreshold=${XXX},IPA
ddress=${XXX},NetMask=${XXX},GATEIPAddress=${XXX},~ZKFPVersion=${XXX},~REXInputFunOn=${XXX},~CardFormatFunOn
=${XXX},~SupAuthrizeFunOn=${XXX},~ReaderCFGFunOn=${XXX},~ReaderLinkageFunOn=${XXX},~RelayStateFunOn=${XXX},~
Ext485ReaderFunOn=${XXX},~TimeAPBFunOn=${XXX},~CtlAllRelayFunOn=${XXX},~LossCardFunOn=${XXX},SimpleEventType
=${XXX},VerifyStyles=${XXX},EventTypes=${XXX},DisableUserFunOn=${XXX},DeleteAndFunOn=${XXX},LogIDFunOn=${XXX},D
ateFmtFunOn=${XXX},DelAllLossCardFunOn=${XXX},AutoClearDay=${XXX},FirstDelayDay=${XXX},DelayDay=${XXX},StopAllV
erify=${XXX},FvFunOn=${XXX},FaceFunOn=${XXX},FingerFunOn=${XXX},CameraOpen=${XXX},AccSupportFunList=${XXX},Aut
oServerFunOn=${XXX},DelayOpenDoorFunOn=${XXX},UserOpenDoorDelayFunOn=${XXX},MultiCardInterTimeFunOn=${XXX},
OutRelaySetFunOn=${XXX},MachineTZFunOn=${XXX},DSTFunOn=${XXX},CardSiteCodeFunOn=${XXX},MulCardUserFunOn=$
{XXX},UserNameFunOn=${XXX},StringPinFunOn=${XXX},MaxLockCount=${XXX},MaxZigbeeCount=${XXX},MaxMCUCardBits=
${XXX},SupportReaderType=${XXX},CmdFormat=${XXX},authKey=${XXX},MultiStageControlFunOn=${XXX},MasterControlOn=
${XXX},SubControlOn=${XXX},BioPhotoFun=${XXX}，BioDataFun=${XXX}
Note： HTTPrequestmethod:POSTmethodURI:/iclock/registryHTTPprotocolversion:1.1
DeviceType： Attendancemodule:att,securitymodule:acc
DeviceName： Devicename
FirmVer:firmwareversion
PushVersion:pushSDKversion
MAC:MACaddressofdevice
CommType:Communicationtype,followingmethod:
Ethernet:cablenetworkcommunication
usb-4G-modem：4Gnetworkcommunication
serial-wireless:Wifi(serialportandSdio)communication
MaxPackageSize:Maximumsizeofcommunicationpackage
LockCount:Numberofdoors
ReaderCount:Numberofheaders
AuxInCount:Numberofauxiliaryinput
AuxOutCount:Numberofauxiliaryoutput
MachineType:machinetyoeIntegratedmachine101
~IsOnlyRFMachine:WhetheronlyRFcardswitchingparametersaresupported
~MaxUserCount:maximumstorageofuserinformation(maximumstorageofcardinformation)
~MaxAttLogCount:Maximumstorageofattendancerecordinformation
~MaxUserFingerCount:maximumstorageofsingleuserfingerprint
MThreshold： fingerprint1：Nmatchingthreshold
IPAddress:IPaddressofcablenetwork
13

NetMask:Subnetmaskofcablenetwork
GATEIPAddress:Gatewayaddressofcablenetwork
~ZKFPVersion:VersionofFingerprintalgorithm
~REXInputFunOn:switchparameterofdoorbuttonlockfunction,unusedintheintegratemachine
~CardFormatFunOn:WhethertheparametersofcustomcardformatfunctioncanbesupportedbyWiganReader.
~SupAuthrizeFunOn:parametersofsuperuser
~Ext485ReaderFunOn:external485header
~TimeAPBFunOn:parametersofAPBswitch
~CtlAllRelayFunOn:parametersofopenallrelayfunction
~LossCardFunOn:parametersoflosingcardfunction
SimpleEventType:eventmerging
VerifyStyles:supportedverificationmode,has32bytes,thefirst16bytescorrespondtodifferentcombinationsofauthentication
modes,detailsin[appendix3][verificationmethodcodedescription],correspondingbyteis1meansthisverificationmethodis
supported,0meansnot,valueis200meansaccesscontrolevent.
EventTypes:supportedeventtype,has32bytes(0-31),everybytehas8bites(representwith2hexadecimaldigits)totalas256
byte(0~255).Thecorrespondingfunctionofeverybytepleasereferto[appendix2][realtimeeventdescription],the
correspondingbyteis1meanssupport, 0meansnot.
Forexample,BF0FE03D30000100000000007000000000000000000000000077002001000000，The0bytemeansBF,and
thebinaryis11111101(lowerbyteisahead),the6thbyteis0,theotheris1,thatmeansinthefunctionthatcontrolledbythe
first8bytes,onlythelinkageeventof6thbytecannotbesupported,andtheotherscanbesupported.
DisableUserFunOn:parametersofblacklistfunction.
DeleteAndFunOn:parametersofdeleteAndfunction.
LogIDFunOn:parametersofidrecordfunction
DateFmtFunOn:parametersofdateformatfunction(controlthevaliditytimeofusertable)
DelAllLossCardFunOn:deleteallparametersofblacklistfunction
AutoClearDay:cleartheintervaltimeofeventdailylogautomatically.
FirstDelayDay:thefirsttimeauthorizeddooropentimeafterunauthenticateduserregistration
DelayDay:thefirsttimeauthorizeddooropendelaytimeafterunauthenticateduserregistration
StopAllVerify:stopallverificationfunctionsandforbidopeningdoorwithcardfunction
FvFunOn:parametersoffingerveinverificationfunction
FaceFunOn:parametersoffaceverificationfunction
FingerFunOn:parametersoffingerprintverificationfunction
CameraOpen:parametersofcamerafunction
AutoServerFunOn:parametersofbackgroundverificationfunction
DelayOpenDoorFunOn:dooropendelayfunction,notsupported
UserOpenDoorDelayFunOn:userdooropentimefunction,notsupported
MultiCardInterTimeFunOn:settheintervaltimeofmultiplecardfunction,notsupported
OutRelaySetFunOn:parametersofoutputconfigurationfunction,notsupported
MachineTZFunOn:settingsoftimezoneofthemachine,notsupported
DSTFunOn:parametersofdaylightsavingtimefunction,notsupported
CardSiteCodeFunOn： Sitecodefunctionofcard
MulCardUserFunOn:mutiplecarduserfunction(logicjudgementusageofdevicebusiness)
UserNameFunOn:usernamefunction
14

StringPinFunOn:supportemployeenumberinstringmode
MaxLockCount:maximumnumberofdoor
MaxZigbeeCount:maximumnumberofZigbee
MaxMCUCardBits:maximumnumberofcardbinarybyte
SupportReaderType:supportreadertype
CmdFormat:commandformat,detailin[appendix14]
MultiStageControlFunOn:multiplestagecontrolparameters,detailin[appendix15]
MasterControlOn:multiplestagecontrolparameters,detailin[appendix15]
SubControlOn:multiplestagecontrolparameters,detailin[appendix15]
BioPhotoFun:photocompariseparameterissupported
BioDataFun:lightvisiblefacetemplateparameterissupported
authKey:communicationkey
AccSupportFunList:obtainfunctionsupportparameteraccordingtothenumberofbyte(thisparametercannotbemodified),if
noparameteruploaded,defaulttobe0.
Note:locationvalueisthecharacterstringlocationofAccSupportFunListparametervalue,startfrom0andfromleftto
right
locationvalue remarks
0 0isnotsupported;1issupportedforbidreaderfunction
1 0isnotsupported;1issupported485readerencryptionfunction
2 0isnotsupported;1issupportedLockdoorfunction
3 0isnotsupported;1issupportedEmergencydoubleopenandemergencydoubleclose
4 0isnotsupported;1issupported.WiegandreaderlightcorrespondingtoRedandgreenthroughdoormagnetism
anddelaystatus
5 0isnotsupported;1issupportedFunctionoflongname
6 0isnotsupported;1issupportedWiegandformatwithsitecode
7 0isnotsupported;1issupportedmultiplecardfunction(thelogicjudgementofsoftwarebusiness,whenitis1,
thesoftwarewillsendtheparametersettingofthedevice)
8 0isnotsupported;1issupportedAuxiliaryinput、theoutbuttoniscontrolledbythetimeperiod
9 0isnotsupported;1issupportedAutomaticdeletionoftemporaryuserseveryday
10 0isnotsupported;1issupportedWgtestfunctionissupported
11 0isnotsupported;1issupportedAccountcommandissupport
12 0isnotsupported;1issupportedDifferentuserhasdifferentverificationmethodindifferenttimeperiod
13 0isnotsupported;1issupportedControl485readerLed
14 0isnotsupported;1issupportedmultipleWiegandformatissupported,thisfunctionhasbeenkept
15 0isnotsupported;1issupportedDooridonlyrepresentforonedoorintheauthoritytable
16 0isnotsupported;1issupportedIndenpendtableofusersuperauthority
17 0isnotsupported;1issupportedAdddoorattributefunctionissupported
18 0isnotsupported;1issupportedreaderattributefunction
19 0isnotsupported;1issupportedAttributetablefunctionofauxiliaryinput
20 0isnotsupported;1issupportedAttributetablefunctionofauxiliaryoutput
21 0isnotsupported;1issupportedParametertablefunctionofthedoor
22 0isnotsupported;1issupportedAntisubmarinetablefunction
23 0isnotsupported;1issupportedInterlocktablefunction
24 0isnotsupported;1issupportedWireless-serialfunction
15

25 0isnotsupported;1issupported4G-usbcommunicationfunction
26 0isnotsupported;1issupportedtablesupportDevIDfield(ifthereisDevIDfieldinthecontrolprotocol)
27 0isnotsupported;1issupportedSlavemachineissupportedornot
28 0isnotsupported;1issupportedDualNICissupportedornot
29 0isnotsupported;1issupportedAuthorizationtableissupportedornot
30 0isnotsupported;1issupportedIDregistrationornot
31 0isnotsupported;1issupportedSwitchbetweenmainandslavemachineofthedeviceissupportedornot
32 0isnotsupported;1issupportedMixedreaderandWiegand/485readerissupportedornotinthedevice
33 0isnotsupported;1issupportedWieganddatamanagement,byteswitching,bitreversal,byteswitchingare
supportedinthedeviceornot
34 0isnotsupported;1issupportedDesfirecardcontrolfunctionissupportedornotinthedevice
35 0isnotsupported;1issupportedSendingQRcodecommandissupportedornot
36 0isnotsupported;1issupportedSendingadvertisementcommandzksq200additionissupportedornot
37 0isnotsupported;1issupportedindoordevicefunctionzksq200additionissupportedornot
38 0isnotsupported;1issupportedPhotouploadingandcomparisingfunctiononthedeviceissupportedornot
39 0isnotsupported;1issupportedIntegratedlightvisiblefacetemplatefunctionissupportedornotinthedevice
Servernormalresponse:
HTTP/1.1200OK
Server:${XXX}
Set-Cookie:${XXX};Path=/;HttpOnly
Content-Type:application/push;charset=UTF-8
Content-Length:${XXX}
Date:${XXX}
RegistryCode=${XXX}
Annotation：
RegistryCode:Servergeneratesrandomnumbers,maximumlengthis32byte
Iftheregistrationfailed,theregistrationcodewillnotreturn,but"406"willreturn.
Forexample:
Clientrequestmessage:
POST/iclock/registry?SN=3383154200002HTTP/1.1
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
16

Content-Language:zh-CN
Content-Length:855
DeviceType=acc,~DeviceName=F20/M,FirmVer=Ver8.0.1.3-20151229,PushVersion=Ver
2.0.22-20161201,CommType=ethernet,MaxPackageSize=2048000,LockCount=1,ReaderCount=2,AuxInCount=0,AuxOutCount=
0,MachineType=101,~IsOnlyRFMachine=0,~MaxUserCount=50,~MaxAttLogCount=10,~MaxUserFingerCount=10,MThreshold=6
0,IPAddress=192.168.213.221,NetMask=255.255.255.0,GATEIPAddress=192.168.213.1,~ZKFPVersion=10,IclockSvrFun=1,Overall
AntiFunOn=0,~REXInputFunOn=0,~CardFormatFunOn=0,~SupAuthrizeFunOn=0,~ReaderCFGFunOn=0,~ReaderLinkageFunOn
=0,~RelayStateFunOn=1,~Ext485ReaderFunOn=0,~TimeAPBFunOn=0,~CtlAllRelayFunOn=0,~LossCardFunOn=0,SimpleEventT
ype=1,VerifyStyles=ff7f0000,EventTypes=BF0FE03D30000100000000007000000000000000000000000077002001000000,Disabl
eUserFunOn=0,DeleteAndFunOn=0,LogIDFunOn=0,DateFmtFunOn=0,DelAllLossCardFunOn=0,AutoClearDay=0,FirstDelayDa
y=0,DelayDay=0,StopAllVerify=0,FvFunOn=0,FaceFunOn=0,FingerFunOn=1,CameraOpen=1,AccSupportFunList=010101000011
1000000111010100011010,AutoServerFunOn=1,DelayOpenDoorFunOn=1,UserOpenDoorDelayFunOn=1,MultiCardInterTimeFu
nOn=1,OutRelaySetFunOn=1,MachineTZFunOn=1,DSTFunOn=1,CardSiteCodeFunOn=1,MulCardUserFunOn=1,UserNameFun
On=1,StringPinFunOn=1,MaxLockCount=4,MaxZigbeeCount=3,MaxMCUCardBits=37,SupportReaderType=1,authKey=dassas
Serverreponse:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Set-Cookie:JSESSIONID=30BFB04B2C8AECC72C01C03BFD549D15;Path=/;HttpOnly
Content-Type:text/plain;charset=ISO-8859-1
Content-Length:23
Date:Mon,09Jan201701:31:59GMT
RegistryCode=Uy47fxftP3
7.5 Download Congfiguration Parameter
Application:
Afterthelastregistrationrequestsuccessfullyreturnedtheregistrationcode,itisnecessaryforthedevicetoactivelyacquirethe
configurationparametersoftheserverbeforecompletingtheentireinitializationprocess.
Clientrequestmessage:
GET/iclock/push?SN=$(SerialNumber)HTTP/1.1
Cookie:token=${XXX},timestamp=${XXX}
Host:${ServerIP}:${ServerPort}
……
Serverreponse:
HTTP/1.1200OK
Server:${XXX}
Content-Type:application/push;charset=UTF-8
Content-Length:${XXX}
17

Date:${XXX}
……
ServerVersion=${XXX}
ServerName=${XXX}
ErrorDelay=${XXX}
RequestDelay=${XXX}
TransTimes=${XXX}
TransInterval=${XXX}
TransTables=${XXX
Realtime=${XXX}
SessionID=${XXX}
TimeoutSec=${XXX}
Annotation:
HTTPrequestmethod:GETmethod
URI:/iclock/push
HTTPprotocolversion:1.1
ServerVersion:serverversion
ServerName:servername
ErrorDelay:Intervaltimebetweenclientreconnectingserverafternetworkfailure(second),suggested30-300seconds,ifno
configurationtheclientdefaultvalueis30seconds
RequestDelay:Intervaltimebetweenclientobtaincommandrequests(second),ifnoconfigurationtheclientdefaultvalueis30
seconds
TransTimes:Timelychecktimepointsfornewdatatransfer,ifnoconfigurationtheclientdefaultvalueis"12:30;14:30”
TransInterval:Checkwhetherthereisatimeintervalfornewdatatobetransmitted(minute),ifnoconfigurationtheclient
defaultvalueis2minutes
TransTables:Needtocheckanduploadnewdata,defaultis"UserTransaction",needtoautomaticallyuploaduserandaccess
controlrecords
Realtime:Whethertheclienttransmitsnewrecordsinrealtime.1meansthatoncethereisnewdatathentransferredittothe
server,0meansthatitistransmittedaccordingtothespecifiedtimeofTransTimesandTransInterval,ifthereisnoconfiguration,
thedefaultvalueis1.
SessionID:PUSHCommunicationsessionID,fromnowonalltherequestsofdevicewillneedthisfieldtocalculatenewToken
TimeoutSec:Setthenetworktimeouttime,iftheclientisnotconfigured,thedefaultvalueis10seconds
Specialdescription:
Tokencalculationmethod:Client-to-ClientRegistrationCode(RegistryCode)、serialnumber(SerialNumber)andSessionID,
MD5encryptioninthese3value,itisthenconvertedtoahexadecimalcharacterstring.Thehexadecimalcharacterstringis
token.
Forexample：
Clientrequestmessage:
POST/iclock/push?SN=3383154200002HTTP/1.1
18

Cookie:token=9d41643bfba01fe8b49143c21defc20a
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:0
Serverreponse:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=ISO-8859-1
Content-Length:218
Date:Mon,09Jan201701:31:59GMT
ServerVersion=3.0.1
ServerName=ADMS
PushVersion=3.0.1
ErrorDelay=60
RequestDelay=2
TransTimes=00:0014:00
TransInterval=1
TransTables=UserTransaction
Realtime=1
SessionID=30BFB04B2C8AECC72C01C03BFD549D15
TimeoutSec=10
7.6 Upload Device Parameter
Application:
Thedevicepushitsownparametersactively,itneedstosettheparameterPushOptionsFlag=1.
Clientrequestmessage:
POST/iclock/cdata?SN=$(SerialNumber)&table=optionsHTTP/1.1
Cookie:token=${XXX},timestamp=${XXX}
Host:${ServerIP}:${ServerPort}
……
Parm1=${XXX},Parm2=${XXX},Parm3=${XXX},Parm3=${XXX},Parm4=${XXX}...
Serverreponse:
19

HTTP/1.1200OK
Server:${XXX}
Content-Length:${XXX}
Date:${XXX}
OK
20

Annotation:
HTTPrequestmethod：POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
Parm1:therequiredparameter,hasthesamemeaningwithParm2,andsoon.
Specialnote:
Tokencalculationmethod:theclientMD5encryptsthevalueofRegistryCode,SerialNumberandSessionID,andthenturnitinto
hexadecimaldisplaystring.Thishexadecimaldisplaystringistoken.
Forexample：
Clientrequestmessage:
POST/iclock/cdata?SN=AJI6181160001&table=optionsHTTP/1.1
Cookie:token=50104b7ee71d8bb2ea10d8f1736b1bf8
Host:192.168.52.44:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
~DeviceName=ProBio,MAC=00:17:61:11:ad:4f,TransactionCount=23,~MaxAttLogCount=10,UserCount=7,~MaxUserCount
=100,PhotoFunOn=1,~MaxUserPhotoCount=3000,FingerFunOn=1,FPVersion=10,~MaxFingerCount=40,FPCount=4,FaceFun
On=1,FaceVersion=7,~MaxFaceCount=2000,FaceCount=3,FvFunOn=0,FvVersion=3,~MaxFvCount=10,FvCount=0,PvFunOn=
0,PvVersion=5,~MaxPvCount=,PvCount=0,Language=69,IPAddress=192.168.52.71,~Platform=ZMM220_TFT,~OEMVendor=
ZKTecoInc.,FWVersion=Ver8.0.4.1-20180102,PushVersion=Ver2.0.34-20180822
Serverresponse:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:2
Date:Wed,22Aug201803:14:29GMT
OK
21

8. Authorization
 Authorizationrequestsonlyformasterequipment,thedefinitionofmaincontrolequipmentin[appendix15]
 Themaincontrolequipmentpushestheinformationofthesub-controlauthorizationtabletothesoftware
•whenstartthedevice,pushtheinformationofauthorizationtabletosoftware.
•Pushtheinformationtothesoftwarewhentheinformationoftheauthorizationchanged.
•Protocol:
•POST/iclock/cdata?SN=123456789&type=registry&table=tabledata&tablename=DeviceAuthorize&count=1
•Host:113.108.97.187:8081
•DeviceAuthorizeSN=%?\tOnline=%?\tIsAuthorize=%?\tAuthorizeInfo=%?\tRegisterInfo=%?
•Note
•SN:serialnumberofsecondarycontroller
•Online:ifthesecondarycontrollerisonlineornot
•IsAuthorize:authorizedornot，0meansnoauthorized,1meansauthorizing,2meansauthorizecompleted.
•AuthorizeInfo:simpleinformationofdevicethatsecondarycontrollerpushedwhennoauthorization
•RegisterInfo:registrationinformationofdevicethatpushedbythesecondarycontrolleraftertheauthorizationofsoftware
 Addingtheauthorizationforsecondarycontrolleraccordingtotheauthorizationtableinformationthat
pushedbythedevice.
•Thesoftwaresendacommandtograntauthorizationforthesecondarycontroller.
•BioIR9000allowcorrespondingsecondarycontrollertopushrelatedregistrationinformationaccordingtotheauthorization
sendedbythesoftware.
•SecondarycontrollerpushtheregistrationinformationofdevicetoBioIR9000
•BioIR9000pushtheregistrationinformationofthesecondarycontrollertothesoftwareimmediately
•Protocol：
•C:295:DATAUPDATEDeviceAuthorizeSN=%?\tIsAuthorize=1
 Softwaresendthefinalauthorizationafterobtaintheregistrationinformationofsecondarycontroller
•Softwaresendthefinalauthorizationafterobtaintheregistrationinformationofsecondarycontroller
•BioIR9000allowtheconnectionofthedeviceandthecorrespondingsecondarycontrolleraccordingtothesending
authorizationinformation
•Completetheauthorization
•Protocol：
•C:296:DATAUPDATEDeviceAuthorizeSN=%?\tIsAuthorize=2
 Softwaredeletetheauthorizedsecondarycontroller
•Protocol：
22

•C:295:DATADELETEDeviceAuthorizeSN=%?
23

9. Heartbeat
Application：
Thisisusedforheartbeatmaintainoftheserver.Whenprocessingthelargeamountofdataupload,usepingtomaintain
heartbeat,whenfinishtheprocessing,maintaintheheartbeatwithgetrequest
Clientrequest：
GET/iclock/ping?SN=$(SerialNumber)HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
OK
Annotation：
HTTPrequestmethod：POSTmethod
URI：/iclock/ping
HTTPprotocolversion：1.1
Forexample：
Clientrequest：
GET/iclock/ping?SN=3383154200002HTTP/1.1
Cookie:token=cb386eb5f8219329db63356fb262ddff
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
24

Content-Language:zh-CN
Serverreponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:2
Date:Tue,10Jan201707:42:41GMT
OK
25

10. Uploading
10.1 Uploading method
Realtimeuploading：
Uploadmessageimmediately,thedevicedefaulttosupportit,andcanbecontroledbytheserver(moredetailsin
‘Realtime’parameterof‘initializationinformationexchange’)
Intervaluploading：
Uploadmessageatintervals,theintervallengthcanbecontroledbytheserver(moredetailsinthe‘TransInterval’parameterof
‘Initializationinformationexchange’)
Timinguploading:
Uploadmessageatthespecifictimepoint,theuploadtimepointcanbecontroledbytheserver(moredetailsinthe‘TransTimes’
parameterof‘Initiailizationinformationexchange’)
10.2 Upload real time event
Realtimeeventistheeventthatgeneratedbythedeviceinrealtime,consideringthenetworkdelay,wecall
alltheeventswithin15secondsrealtimeevent.Theeventcodeanddecriptionofrealtimeeventin
[appendix2]
Application：
Whenareal-timeeventoccurs,thedeviceisrequiredtouploadthereal-timeeventinformationtothesoftwareimmediately.
Clientrequest：
POST/iclock/cdata?SN=$(SerialNumber)&table=rtlogHTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Serverresponse：
HTTP/1.1200OK
26

Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
OK
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
Tablename:rtlog
Requestentity:${DataRecord},realtimeeventdata,dataformatasfollowing
time=${Time}${HT}pin=${Pin}${HT}cardno=${XXX}${HT}eventaddr=${XXX}${HT}event=${XXX}${HT}inoutstatus=${XXX}${HT}ve
rifytype=${XXX}${HT}index=$(xxx)
Time:time,format:XXXX-XX-XXXX:XX:XX
pin:Employeenumber
cardno:Cardnumber
eventaddr:eventpoint,defaulttobedoorid
event:eventcode,referring[appendix2]
inoutstatus:statusofinandout,0meansin,1meansout
verifytype:Currentverificationmethod
index:recordofaccesscontrolid,theIDstoredinthedeviceofaccesscontrolrecordisunique.
Forexample：
Clientrequest：
POST/iclock/cdata?SN=3383154200002&table=rtlogHTTP/1.1
Cookie:token=cb386eb5f8219329db63356fb262ddff
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:99
time=2017-01-1011:49:32 pin=0 cardno=0 eventaddr=1event=27 inoutstatus=1 verifytype=0 index=21
Serverreponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:2
Date:Tue,10Jan201703:49:32GMT
27

OK
10.3 Real time status uploading
Realtimestatusisthecurrentstatusorthecurrentlogicstatusofthephysicaldevice.Forexample,relay,door
magnetism,roadgate,alarm,andsoon.
Application：
Usedtouploadsomeaccessstatusinformationofthecurrentdevicetothesoftwareregularlyornotifythesoftware
immediatelywhensomeaccessstatuschanges.
Clientrequest：
POST/iclock/cdata?SN=$(SerialNumber)&table=rtstateHTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Serverresponse:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
OK
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
Tablename:rtstate
Requestentity:${DataRecord},realtimedatastatus,formatasfollowing
time=${XXX}${HT}sensor=AABB${HT}relay=CC${HT}alarm=DDEEFFGGHHIIJJKK
time:meanscurrenttime,format:XXXX-XX-XXXX:XX:XX
sensor:meansdoormagnetism,everydooruse2binarybites,AAmeansdoor1-4,BBmeansdoor5-8,door1occupythe
firstandthesecondbitsofthefirstbyte.And accordingtothis,0b00meansnomagnetismnow,0b01meanscurrentdooris
closed(withdoormagnetism),0b10meansdoorisopened(nodoormagnetism)；
28

relay:Representstherelaystatus,eachdooroccupiesabinarybit,0b0indicatestherelaysuction,0b1indicatestherelay
disconnection,thefirstistherelaystatus,andsoon.；
alarm:Representsthealarmstatus.Fourgatesoccupyonebyteandeachgateoccupieseightbinarybits.Uptoeightkinds
ofalarmscanbeexpressed,DDisanalarmstate,andsoon,thecurrentdefinitionofalarmisasfollows.：
the1stbit： Accidentaldooropening
the2ndbit:Antidemolitionalarm
the3rdbit:Coercioncodealarm
the4thbit:Coercionfingerprintalarm
the5thbit:alarmofdoormagnetismtimeout
the6th-8th:reserve
Forexample：
Clientrequest：
POST/iclock/cdata?SN=3383154200002&table=rtstateHTTP/1.1
Cookie:token=cb386eb5f8219329db63356fb262ddff
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:69
time=2017-01-1015:42:40 sensor=00 relay=00 alarm=0200000000000000
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:2
Date:Tue,10Jan201707:42:41GMT
OK
10.4 Uploading the return result of the command
Application：
Afterthecommandissuedbytheserveriscompleted,theexecutionresultisreturnedtoinformtheserveroftheexecutionof
thecommand.
Clientrequest：
29

POST/iclock/devicecmd?SN=$(SerialNumber)HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:35
……
${DataRecord}
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=ISO-8859-1
Content-Length:${XXX}
Date:${XXX}
OK
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/devicecmd
HTTPprotocolversion:1.1
Requestentity：${DataRecord},commandreturnresult,dataformatasfollowing
ID=${XXX}&Return=${XXX}&CMD=${XXX}&SN=${XXX}
ID:CommandID,appearswhensoftwaresendscachingcommands
Return:thereturnvalueofcommandexecution
multilevelcontrolparameters,see[appendix15]
Whenthesub-commandissuedbytheservergoestothemaincontroldevice,themaincontroldevicereceivesa
returnof-5000,indicatingthatithasreceivedthecommandtobeexecuted
Whentheserversendamaincontrolcommandoranon-multilevel,orcompleteasubcontrolcommand,return
valueisagenericerrorcode,see[appendix1],largerthan0meanssuccess,lessthan0meansfail.
CMD:commandtype
SN:Serialnumberofthesubcontrol,onlyreturnvalueofsubcontrolhasSN.Thedefinitionofsubcontrolin[appendix15]
${LF}isusedtoconnectmultiplerecords.
Forexample：
Clientrequest：
POST/iclock/devicecmd?SN=3383154200002HTTP/1.1
Cookie:token=1637f0b091af92b0cc66b8eede0ae48e
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
30

Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:35
ID=1&Return=0&CMD=DATAUPDATE
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=ISO-8859-1
Content-Length:2
Date:Wed,11Jan201701:30:08GMT
OK
10.5 Uploading user information
Application：
Thedeviceactivelyuploadsuserinformation,whichisoftenusedtoautomaticallyuploaduserstotheserverafterregistering
users.
Clientrequest:
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=user&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:{ServerIP}:${ServerPort}
Content-Length:${XXX}
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
Tabletypetable：tabledata
Tablename：user
Count:Numberofusersuploadingthismessage
Requestentity：${DataRecord},userdata,dataformatasfollowing
user
uid=${XXX}$(HT)cardno=${XXX}$(HT)pin=${XXX}$(HT)password=${XXX}$(HT)group=${XXX}$(HT)starttime=${XXX}$(HT)endti
me=${XXX}$(HT)name=${XXX}$(HT)privilege=${XXX}$(HT)disable=${XXX}$(HT)verify=${XXX}
31

uid:userIDinthedevice
cardno:cardnumber,thecardnumberisanunsignedintegerdatastorage,andthevalueissuedbythesoftwaresupports
uploadingintwoformats.
a、Hexadecimaldata,formatas[%02x%02x%02x%02x],fromlefttoright,itrepresentsthefirst,second,third,and
fourthbytes,suchasthecardnumber123456789,thenCard=[15CD5B07]
b、Stringdata,suchascardnumberis123456789,thenCard=123456789
pin:employeenumberofuser
password:passwordoftheuser,thelargestlengthis6byte.
Group:accesscontrolgroupofuser
Starttime:Uservaliditystarttime
IfthevalueofthedeviceparameterDateFmtFunOnis1,forexample:starttime=583512660， starttimeis
calculatedbythe[Appendix5]algorithm,andthetime,forexampletheyear,month,day,hour,minute,secondareobtainedby
[Appendix6]method.
IfthedevicevalueofDateFmtFunOnis0,thentheformatisYYYYMMDD
endtime： endtimeofuservalidityperiod
IfthedevicevalueofDateFmtFunOnis1,forexample：endtime=583512660，endtimeiscalculatedbythe
[Appendix5]algorithm,andthetime,forexampletheyear,month,day,hour,minute,secondareobtainedby[Appendix6]
method.
IfthevalueofdeviceparameterDateFmtFunOnis0,theformatisYYYYMMDD
name： username,whenthelanguageofdeviceisChinese,useGB2312code,whenthelanguageofdeviceisothers,use
UTF-8code.
privilege： Userprivileges
disable： ifitisintheblacklistornot.
verify： Supportedverificationmethods
${LF}isusedtoconnectmultiplerecords.
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
user=${XXX}
Annotation：
User:Numberofusersreceivedbythisserver
Forexample：
32

Clientrequest：
POST/iclock/cdata?SN=3383154200002&table=tabledata&tablename=user&count=1HTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:104
useruid=5 cardno=pin=4 password= group=1starttime=0endtime=0 name= privilege=0disable=0 verify=0
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:6
Date:Thu,12Jan201700:49:31GMT
user=1
10.6 Uploading Identification Information
Application:
ThedeviceuploadstheIDcardinformationautomatically.ItisoftenusedtouploadtheIDcardtotheserverautomaticallyafter
thedeviceregisterstheIDcard.
Clientrequest：
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=identitycard&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:{ServerIP}:${ServerPort}
Content-Length:${XXX}
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
33

HTTPprotocolversion：1.1
Tabletypetable：tabledata
Tablename：identitycard
Count:Numberofusersuploadingthismessage
Requestentity：${DataRecord},userdata,formatasfollowing
identitycard
pin=${XXX}$(HT)SN_Num=${XXX}$(HT)ID_Num=${XXX}$(HT)DN_Num=${XXX}$(HT)Name=${XXX}$(HT)Gender=${XXX}$(HT)
Nation=${XXX}$(HT)Birthday=${XXX}$(HT)Valid_Info=${XXX}$(HT)Address=${XXX}$(HT)Additional_Info=${XXX}$(HT)Issuer=${
XXX}$(HT)Photo=${XXX}$(HT)PhotoJPG=${XXX}$(HT)FP_Template1=${XXX}$(HT)FP_Template2=${XXX}$(HT)Reserve=${XXX}
$(HT)Notice=${XXX}
note：
pin:useremployeenumber
SN_Num：physicalcardnumberofIDcard
ID_Num：IDcardnumber
DN_Num:serialnumberofIDcard(managementnumberofcard)
Name：Name,useUTF-8coding
Gender：Gendercode
1,"male"
2,"female"
Nation：Nationalcode
0,"Decodingerror"
1,"Han"
2,"Menggu"
3,"Hui"
4,"Zang"
5,"Uygur"
6,"Miao"
7,"Yi"
8,"Zhuang"
9,"Buyi"
10,"Chaoxian"
11,"Man"
12,"Dong"
13,"Yao"
14,"Bai"
15,"Tujia"
16,"Hani"
17,"Kazakh"
18,"Dai"
19,"Li"
34

20,"Lisu"
21,"Wa"
22,"She"
23,"Gaoshan"
24,"Lahu"
25,"Shui"
26,"Dongxiang"
27,"Naxi"
28,"Jingpo"
29,"Kirgiz"
30,"Tu"
31,"Daur"
32,"Mulam"
33,"Qiang"
34,"Blang"
35,"Sara"
36,"Maonan"
37,"Gelo"
38,"Xibo"
39,"Achang"
40,"Pumi"
41,"Tajik"
42,"Nu"
43,"Ozbek"
44,"Russian"
45,"Ewenki"
46,"DePleiades"
47,"Baoan"
48,"Yugur"
49,"Jing"
50,"Tatar"
51,"Derung"
52,"Oroqen"
53,"Hezhe"
54,"Moinba"
55,"Lhoba"
56,"Jino"
57,"codeerror"
97,"Others"
98,"Foreigners"
Birthday：birthdate(format:yyyyMMdd)
Valid_Info：validityperiod,startdateandenddate(format:yyyyMMddyyyyMMdd）
Address：address,useUTF-8coding
35

Additional_Info：machinereadableadditionaladdress,useUTF-8coding
Issuer：signingandissuingorganization,useUTF-8coding
Photo：thephotodatastoredintheIDcardisencryptedandconvertedintoBase64datacontentfortransmission.
PhotoJPG：ThephotodatastoredinIDcardisdecryptedandtransformedintoBase64datacontentfortransmission.。
FP_Template1:Fingerprint1_Fingerprintfeaturedata
FP_Template2:Fingerprint2_Fingerprintfeaturedata
Reserve:Reservedfields
Notice:annotationinformation,useUTF-8coding
${LF}isusedtoconnectmultiplerecords.
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
identitycard=${XXX}
annotation：
identitycard:ThenumberofIDcardsreceivedbythisserver
Forexample：
Clientrequest：
POST/iclock/cdata?SN=3383154200002&table=tabledata&tablename=identitycard&count=1HTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:104
identitycardpin=1 SN_Num=26121292460088826975IDNum=210102199212182xxxx DNNum= Name=Zhangsan
Gender=1 Nation=1 Birthday=19911218 ValidInfo=2013091220230912 Address=GuangdongDongguantangxia
xxxxx AdditionalInfo=Issuer=xxxPoliceoffice Photo=V0xmAH4AMgAA/apmyEd8
PhotoJPG=Y0tKqWNPzyEd8Pn0EhRsgAAjeWPxiUzLaPU1w=
FPTemplate1=QwGIEgELUQAAAAAAAAAAAAAAACgBmnIcAf///////0wZqfwuJK78PzJg/lw
36

FPTemplate2=QwGIEgEQUAAAAAAAAAAAAAAAADIBmkbyAP///////3UYCPxXQs38qEVW/rpLovwyUBv8WV8Reserve=
Notice=
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:6
Date:Thu,12Jan201700:49:31GMT
identitycard=1
10.7 Uploading Fingerprint Template
Application：
Thedeviceautomaticallyuploadsfingerprinttemplate,whichisoftenusedtoautomaticallyuploadthefingerprinttotheserver
afterthedeviceregisterstheuser'sfingerprint
Clientrequest：
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=templatev10&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
Count:Numberoffingerprinttemplatescontainedinarequest
Tabletypetable：tabledata
Tablename：user
Requestentity：${DataRecord}，fingerprinttemplate，dataformatasfollowing
templatev10
size=${XXX}$(HT)uid=${XXX}$(HT)pin=${XXX}$(HT)fingerid=${XXX}$(HT)valid=${XXX}$(HT)template=${XXX}$(HT)resverd=${X
XX}$(HT)endtag=${XXX}
templatev10:datatypeisafingerprinttemplate,thesupportedfingerprintalgorithmversionnotexceed10.0
size:Sizeoffingerprinttemplateafteritconvertedtobase64format
uid:IDoffingerprinttemplateinthedevice
pin:thecorrespondingemployeenumberoffingprinttemplate
37

fingered:idofeveryuser’s fingerprint,usedtodistinguishthedifferentfinger,0~9meansnormalfingerprint,normal
fingerprintidadd16(forexample6+16=22),idofeveryuser’sfingerprint,usedtodistinguishdifferentfingers,0~9means
normalfingerprint,idofnormalfingerprintadd16(forexample6+16=22)meansforcedfingerprint.Theforcedfingerprintneeds
toadd16whenituploadedtothedevice..
valid： thelogoofcoercefingerprintinthedevice,0meansinvalidfingerprint,1meansnormalfingerprint,3meanscoerce
fingerprint,thefingeredisusedtodistinguishnormalandcoercefingerprintinthedevice.Ifthevalidvalueis3needtobesetas
1whenuploaditintodevice.
Template:dataofthefingerprinttemplate,whentransferit,theoriginalbinaryfingerprinttemplateneedtobebase64coding.
resverd：
endtag：
${LF}isusedtoconnectmultiplerecords
Serverreponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:${XXX}
Date:${XXX}
templatev10=${XXX}
Annotation：
templatev10:thenumberofthe10.0algorithmfingerprinttemplatethatreceivedbytheserver.
Forexample：
Clientrequest：
POST/iclock/cdata?SN=3383154200002&table=tabledata&tablename=templatev10&count=2HTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:3900
templatev10size=1808 uid=4 pin=4 fingerid=7 valid=1
template=TAlTUzIxAAAFSksECAUHCc7QAAAdS2kBAAAAhfcvU0o3AIAPswD/AItFJQBWAG0PcABfSo0PogBhAE0PeEpnAIEPq
ACjAAlFcAB0AAQPvwCBSoEPvACTANEPGUqcAOoPSgBkAGtEOwCpAO0OAACpSo8PFgC9AKwPWUrBAGcPLAAPAFpFjQDN
AHYPEADIShoPagDRAKcPf0riAFcPLQAtAFxElADtAGEPpwDqSkoP3ADxAOMP/krzACMPmgA8ABRFHgD8ANkO+AAFS00PLA
38

ACAZUOx0oDAZgOdADPATdFvAAOAY8OnAAKSzoPyAAVAU8NT0oWAT8PowDkAQNF3wAhAYENUQApSxIPQQAwAfsPBU
s5AYIOUAD4AS5FEAE9AYwO8QBES0AOewBHAd8PR0pRATIPGwCWAV9FahcnAzN/9wRDQT+H/+9bh+JrUMtkBbIAFH4s/XN
DXH1GAPr51YZQy/ePqYVZhap9qDfHAOf5oYvaCB7Ep/zegJt8RIE7Q5aEgYEmBCORoDUjdV8bLQ8ngAM0PAbG+bJ+fPtnQvN1
aSNCFEMVE8ef9Yf5wf6EDm9SzPaZDwXjRIJsQVAPUFOtDxPsIL0D6F4YXgQDkBNH4/z/Cbem5bMP9IeGuYiBgmuMtLZgD933
wXjoBPSxOQsdEdJ0DPv/ohfewPsIB5+ItLY8C9rwjP9s9QhALATt95EDJPVnMm9+lfqW9t8CUEfP+RPgYRVY/RRJCPmaApf7MO2
0sNDvgQ2LD25rZFsYBTkbRgk3805c8PEpCg70yxgjYAodP0PuHtgjJQQAAvIoUg3FOQVahMBKQ/8FxYoHQz4IAHoHCY5TCkok
D/04wMAF/m2KYAsAKhYDllFJRAELK/TBMTpHx30TAAky/cP1/lYRwP/AcQYAlzKGi8NpCwBaNsNCxQF2BgBSOH29wQFKtjsTf
Q0A0VDxHUDAVf8LAO1U9XE8WwQAuVvJQQlKn16Mc8GAB2QCSqdhAzZMDMWYZ8xThHfACQC8Y4PKaMEKAIFmw0/EBsE
HAKtnCTvB+hMIAHloff9GcQlKdHQGXsH/BDb6QgF2gobCwUbBAEp/hQA2CgC3h4U0wsE/BAAsSWdeWQESjun//4L+bbVC/0w
GAL9XDPiLWwYAv5cTgcEQSguc58AvwPZgXYr8ZBEAwatWwnfBw8H/wsCF1QC25o1xg3HB/lEJBf+sDP9DSxbFGr+jaf5MNv7/Ol
VitxcABb7i/pP/NwtHRMBNBQCdwWzOEwDRypeEBcKDtMOTZwQAKQ5gakQBkMwDLv8FMsSKmgcA2cwW8jwASmfQacKIC
MWJ1T3AxMHBkwTF19RQQw0AaNVkB8GBFsBbDwB35KXFicLEUMHCEgBU6nKNxcbBwcN8VsI5RwFm6977wDr8K3L+BACZ7
QPnDgXY8WfFyMLCAcDGi8P/wP8DADryG7UKAF7zU8M6w8fCgwsAZPNMBMRsw8MGAN3zJJDBH0sU9KBqc2+vw8QuxXLB/8
EExfzzbW4FAJ33DDh2AUqU+S3GwgPFnPhZwQUQHABWBIwBWogBMKEIEPwDVTFZBxA/BEy2TgJaKgVWgyYF1ZIDasKUGR
DTClv+xInDxP+ywcIBgvqIw//DwH8Q1XQIfonBwYh+weMJFRMTQMPAloHCEEJQQnDEwQMQiRo4igQQpx8DwAb8GlsUIaTB/n
SuwoUliIPA/8HCr/sCWqYlDJAzCdWYK13DjF4gERXrpMR9d8CIhMKGBmLHi/7Bwf39+cEQSgo2nQQQVEDogwBaf0oewnME1f9h
N0tSQgALQ8QABUFEUg== resverd= endtag=
templatev10size=1928 uid=3 pin=4 fingerid=6 valid=1
template=TOVTUzIxAAAFpqkECAUHCc7QAAAdp2kBAAAAhUs1zKYXAPUPzgD2AP+pCgE6AAYOFgBDpgEPtQBSAL0Pk6ZVA
PYP8ACRAAOpmABoAPQPDABopgcPNgCCACsO2KaHAIYPqQBNAPiprACTAHYPMQCRphMPrwCeAMcPN6alAOoOEQBvAO
etQQCqAGoO2wC3pmQLpACyALMPI6a4AOoLZgAEAPWpvwDJAA0PxAHRphwOqADWAM4PEqbcAOIPuQAnAISpowDlAAM
PjwDjpukPYQDqACsPq6buABEP/wA6ACapaAAAAfMP1AADp2UPkQALAbIPqqYPASAPbgDRAfGplQAVARYPvAAZp/8PFQAg
AaIOaKYmAf8P9wDiASiplQAqAS8O3AA2p+IOpgAzAf0OZ6Y0Af4P3ADyATGpbAA4AXgO9gBMp+UPZQBMAa8Ps6ZUAS4No
ACZAUKowQBdASMNAP/CUtp/vf1BByeG26fyCgMPNQlT/Pcuh4T6eDJ1AAWPJr76DgheASIATKdzfbr5ooDnkUOs2wXKhueK1H
enJnIRtIu5/vcJQdG9e1YABY/KDyqpOY81BtWObIDopPyGtXy5+1/5rCaDgI4FOH90hADY4HbWACpp8YdopDAL1gYqiyoIuCjcBxK
Zpv/aD+61xAiRjWEDt/rjJGd/XXCZebyCnFJM+HmGof5z9nJeGArF/loCyBBINiQLpvoiC3LzwKdABrr0Vf8jhlImPWNxew5YEA/jDiM
QpfjR9YABJQWs6WH7HQwgAHxNUIXVB0OFoADELtwBvvgeDiYPYF8QGeYwVX1/AVIm3An2JXoOSYtYp7yWOginEHYIkdnIeF
kSOgFmfULb5PbRbuJuqQ/ATAP6LRo+JMcS/VHj3DvwsHjtYw+9ASBQAQMF4k4Apr8BdML/wMAAx6Fq/0sLAOfCgMFk/GvAbw
MAKgxyZgwA8BR3wKNWbmcQAQQeg34HUsVZcVQSAQsmRXFh+8P/a2UGAdcsf1llEgEMNICv/4FYxUPBVAUAEkYFZysKARV
HkwbAjP4GALlQ9y+CCAU0VHBq/1cNxbFQ1v/CwGvB/zjGx6UB9FUJwgrFnWZSwcH9//5RyACQz3DBWsDB/gD+N6wBnWr0wP8
6wPlmSgcAzW0A9EYWpxR+l4WWwQXAxWRkbQQArYQ/MAimpIl6wsBpl8BloAGtigBK/sgArDZ2c37AwMC+AwVekxDBAwAZ
Ulf7rwGxk/r+//BUHacNk5NtecM7wcRma2vA/cXDBBYEsJWew/+HwFxqbviYDgCpl3cEa3bPbgkAs5r97jf7qQGrn3p+agXBxlhdCAC
zoAaRNgCmobB6wsDBzwCtFPw1//7AV8YAkB92wg8Aabw1wDiJ/v82wAQA08BnYP4KAGLDab1kUqoBdMV0icI7wcVn/vwJAMH
KzP5E8AcAPNBkcwYLBQrSBv7/OP+GBgUC13qEwAwAadkMWP7/wDZCDcW25CCIc8NnwBLFTeFBVf9GwP7+OjtRtwFk5uvAO
Dr9+1lH/8IxCwBy5wxb/j7/VQgAmO1oZHFXBwCy7cz9+ljB/xAAqu5JxMdZw39w/sIjyQC0VBI4NcBGGsQS8gRrwnnAfsKx/4P8NRE
Abf7w8P34Z/81wEDBA9QCBIT/EBCrC4xUwYJkT/0/CRCzyBf4Zv8ywggQsdceNllzBxCXFgzkOQ22fxv9/f78O/3FoxFwIv3/Ks0QdI4
B/xUfCBCsKmFZwET/BRD77yk4oxH2Ky1VBdWYKYv8HwQQZTQy//+iEaU2OjkE1aozlikGEGk5bQdRAraCOYDHQ//BENicMEwG
EH8/rMLFlAcQjkN6xzrA/rcRNUfnwVs5wvhm/fz+/jYD1Y9O6vwDEINMXgQFFcVPaf/A/RrVAVxPwYH/wUb9jv74mv5LX1JCAM5D
BKYBC0VS resverd= endtag=
Serverreponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Length:13
39

Date:Thu,12Jan201700:49:32GMT
templatev10=2
10.8 Uploading Comparison Photo
Application:
Uploadingcomparisonphotoofthelightvisibledevice,usuallyusedforuploadingcomparisonphotoofdeviceafteruser
registration
Clientrequest：
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=biophoto&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
count=${XXX}:Numberofbiophotosincludedinarequest
Hostheaderfield:${Required}
Content-Lengthheaderfield:${Required}
Otherheaderfield:${Optional}
Requestentity：${DataRecord},dataofthecomparisonphoto,dataformatasfollowing
biophoto${SP}pin=${XXX}${HT}filename=${XXX}${HT}type=${XXX}${HT}size=${XXX}${HT}content=${XXX}
note：
pin=${XXX}:Useremployeenumber
filename=${XXX}:Filenameofthebiosignaturephoto,onlysupportjpgformat.
type=${XXX}:Biometricstype.
valuemeaning
0universal
1fingerprint
2face(nearinfrared)
3voiceprint
4iris
5retina
6palmprint
40

7fingervein
8palm
9lightvisibleface
size=${XXX}:thelengthofphotoofbiosignatureafterbase64coding
content=${XXX}：duringthetransferring,thebinarybimsignaturephotoneedtobebase64coded.
${LF}isusedtoconnectmultiplerecords.
Serverresponse：
HTTP/1.1200OK
Content-Length:${XXX}
……
biophoto=${XXX}
Annotation：
HTTPstatusline: usethestandardHTTPprotocoldefinition
HTTPresponseheaderfield:
Content-Lengthheaderfield：accordingtotheHTTP1.1protocol，usethisheaderfieldtospecifythelengthoftheresponse
entitydata,ifthesizeofresponseentityisnotsure,Transfer-Encoding:chunkedcanbealsosupported,Content-Lengthand
Transfer-EncodingheaderfieldisthestandarddefinitionofHTTPprotocol,nomoredescriptionhere.
responseentity:whentheserverreceivedataasusuallyandprocesssuccessfullythenreplybiophoto=${XXX},${XXX}represent
forthenumberofsuccessfullyprocessedrecords,whenanerrorhappened,replythedescriptionoftheerror.
Forexample：
Clientrequest：
POST/iclock/cdata?SN=0316144680030&table=tabledata&tablename=biophoto&count=1HTTP/1.1
Host:58.250.50.81:8011
User-Agent:iClockProxy/1.09
Connection:close
Accept:*/*
Content-Length:95040
biophotopin=123 filename=123.jpg type=9 size=95040 content=AAAA........
Serverresponse:
HTTP/1.1200OK
Server:nginx/1.6.0
Date:Thu,30Jul201507:25:38GMT
Content-Type:text/plain
41

Content-Length:4
Connection:close
Pragma:no-cache
Cache-Control:no-store
biophoto=1
10.9 Uploading Captured Photos
Application
Uploadingcapturedphotosinlightvisibledevice,usuallyusedtouploadingcapturedphotofortheserverautomatically.
Clientrequest：
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=ATTPHOTO&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion：1.1
count=${XXX}:Numberofthecapturedphotoincludinginthefirstrequest
Hostheaderfield:${Required}
Content-Lengthheaderfield:${Required}
Otherheaderfield:${Optional}
Requestentity:${DataRecord},dataofattendancephoto,dataformatasfollowing
pin=${XXX}${HT}sn=${XXX}${HT}size=${XXX}${HT}photo=${XXX}
Note：
pin=${XXX}:Nameoftheattendancephoto.
sn=${XXX}:Serialnumberofthedevice.
size=${XXX}:theoriginalsizeofthecapturedphoto.
photo=${XXX}：whentransfersd,theoriginalbinarybiometricimageneedstobebase64coded.。
${LF}isusedtoconnectthemultiplerecords.
Serverresponse：
42

HTTP/1.1200OK
Content-Length:${XXX}
……
ATTPHOTO=${XXX}
Annotation：
HTTPstatusline:usethestandardHTTPprotocoldefinitions
HTTPresponseheaderfield：
Content-Lengthheaderfield:accordingtotheHTTP1.1protocol,usuallyusethisheaderfieldtoappointthelengthofthe
reponseentity,ifthesizeoftheresponseisuncertain,Transfer-Encodingisalsosupported:chunked，Content-Lengthand
Transfer-Encodingheaderfield,allofthemarethestandarddefinitionofHTTPprotocol,nomoredescriptionhere.
Responseentity:whenserverreceivethedataandprocesseditsuccessfully,thenreplyATTPHOTO=${XXX},${XXX}represent
forthenumberofthephotobesuccessfullyprocessed,whenanerrorhappen,replythedescriptionoftheerror.
Forexample：
Clientrequest：
POST/iclock/cdata?SN=1809140006&table=tabledata&tablename=ATTPHOTO&count=1HTTP/1.1
Host:58.250.50.81:8011
User-Agent:iClockProxy/1.09
Connection:close
Accept:*/*
Content-Length:30327
pin=20181003143617-22.jpg sn=1809140006 size=22701
photo=/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJ
mBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSk
pKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAUAAtADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAw
QFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYG
RolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqr
KztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQ
FBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl
8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaa
nqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBXXIPFVpI+fbHW
rn1pjJnOKgZ
Serverresponse：
HTTP/1.1200OK
Server:nginx/1.6.0
Date:Thu,30Jul201507:25:38GMT
43

Content-Type:text/plain
Content-Length:10
Connection:close
Pragma:no-cache
Cache-Control:no-store
ATTPHOTO=1
10.10 Uploading user photo
Application：
Deviceuploadsuserphotos,oftenusedtouploaduserphotostotheserverautomatically.
Clientrequest：
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=userpic&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
count=${XXX}:Numberofuserphotosincludedinarequest
Hostheaderfield:${Required}
Content-Lengthheaderfield：${Required}
Otherheaderfield:${Optional}
Requestentity:${DataRecord},dataofattendancephoto,dataformatasfollowing
userpicpin=${XXX}${HT}filename=${XXX}${HT}size=${XXX}${HT}content=${XXX}
Note：
pin=${XXX}:useremployeenumber.
filename=${XXX}:filenameofuserphoto,onlyjpgformatissupported.
size=${XXX}:thelengthoftheuserphotoafterbase64coded.
content=${XXX}:duringthetransferring,theoribinaryuserphotoneedtobebase64coded.
${LF}isusedtoconnectmultiplerecords.
Serverresponse：
44

HTTP/1.1200OK
Content-Length:${XXX}
……
userpic=${XXX}
Annotation：
HTTPstatusline:usethestandardHTTPprotocoldefinition
HTTPresponseheaderfield：
Content-Lengthheaderfield:accordingtoHTTP1.1protocol,usuallyusethisheaderfieldtoappointthelengthofthereponse
entity,ifthesizeoftheresponseisuncertain,Transfer-Encodingisalsosupported:chunked，Content-Lengthand
Transfer-Encodingheaderfield,allofthemarethestandarddefinitionofHTTPprotocol,nomoredescriptionhere.
Responseentity:whenserverreceivethedataandprocesseditsuccessfully,thenreplyATTPHOTO=${XXX},${XXX}represent
forthenumberofthephotobesuccessfullyprocessed,whenanerrorhappen,replythedescriptionoftheerror.
Annotation：
Clientrequest：
POST/iclock/cdata?SN=1809140006&table=tabledata&tablename=userpic&count=1HTTP/1.1
Host:58.250.50.81:8011
User-Agent:iClockProxy/1.09
Connection:close
Accept:*/*
Content-Length:29848
userpicpin=1 filename=1.jpg size=22320
content=/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqe
JmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKS
kpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAOoAnQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECA
wQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhc
YGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6i
pqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECA
wQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkN
OEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOk
paanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDUoooqQCiiig
AooooAK
Serverresponse：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=utf-8
45

Connection:close
Content-Length:24
Date:Thu,08Nov201806:16:41GMT
userpic=1
10.11 Uploading Integration Template
Application：
Follow-upnewbiometrictemplatewillbeuploadedanddownloadedinaunifiedformat,usingthedatatypetodistinguish
whichbiometrictemplateis,usinganintegratedformat:palmtemplate,etc.
Clientrequest：
POST/iclock/cdata?SN=${SerialNumber}&table=tabledata&tablename=biodata&count=${XXX}HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
${DataRecord}
Annotation：
HTTPrequestmethod:POSTmethod
URI:/iclock/cdata
HTTPprotocolversion:1.1
count=${XXX}:Numberofintegrationtemplatescontainedinarequest
Hostheaderfield:${Required}
Content-Lengthheaderfield:${Required}
Otherheaderfield：${Optional}
Requestentity:${DataRecord}，attendancephotodatainthefollowingformat
biodatapin=${XXX}${HT}no=${XXX}${HT}index=${XXX}${HT}valid=${XXX}${HT}duress=${XXX}${HT}
type=${XXX}${HT}majorver=${XXX}${HT}minorver=${XXX}${HT}format=${XXX}${HT}tmp=${XXX}
Note：
pin=${XXX}:useremployeenumber.
no=${XXX}：Biologicalindividualnumber,defaultvalueis0
【fingerprint】numberis:0-9,Thecorrespondingfingeris:lefthand:thumb/ringfinger/middlefinger/indexfinger/
thumb,Righthand:thumb/indexfinger/middlefinger/ringfinger/littlethumb;
【fingervein】Sameasfingerprints
【face】 allare0
46

【iris】 0islefteye,1isrighteye
【Palm】 0islefthand,1isrighthand
index=${XXX}:Biologicalindividualtemplatenumber,suchasonefingertostoremultipletemplates.Startfrom0.
valid=${XXX}:Whetherthelabelisvalid,0:invalid,1:valid,defaultis1。
duress=${XXX}:whetherisitcoercionornot,0:noncoercion,1:coercion,defaultis0.
type=${XXX}:Biometrictypes
value meanings
0 universal
1 fingerprint
2 face
3 voiceprint
4 iris
5 retina
6 palmprint
7 fingervein
8 palm
9 lightvisibleface
majorver=${XXX}:mainversionnumber,forexample:fingerprintalgorithmversion10.3,mainversionis10,subversionis3.
【fingerprint】9.0、10.3and12.0
【fingervein】 3.0
【face】 5.0、7.0and8.0
【palm】1.0
minorver=${XXX}：subversionnumber,forexample:fingerprintalgorithmversion10.3,mainversionis10,subversionis3.
【fingerprint】9.0、10.3and12.0
【fingervein】3.0
【face】5.0、7.0and8.0
【palm】1.0pin=${XXX}:nameoftheattendancephoto
format=${XXX}:formatofthetemplate,forexamplefingerprinthasZK\ISO\ANSIandsoon.
【fingerprint】
value format
0 ZK
1 ISO
2 ANSI
【fingervein】
value format
0 ZK
【face】
value format
47

0 ZK
【palm】
value format
0 ZK
tmp=${XXX}:datatemplate,needtobase64codingtooriginalbinaryfingerprinttemplate.
${LF}isusedtoconncetmultiplerecords.
Serverresponse：
HTTP/1.1200OK
Content-Length:${XXX}
……
biodata=${XXX}
annotation：
HTTPstatusline:usestandardHTTPprotocoldefinition
HTTPresponseentity：
Content-Lengthheaderfield:accordingtoHTTP1.1protocol,usuallyusethisheaderfieldtoappointthelengthofthereponse
entity,ifthesizeoftheresponseisuncertain,Transfer-Encodingisalsosupported:chunked，Content-Lengthand
Transfer-Encodingheaderfield,allofthemarethestandarddefinitionofHTTPprotocol,nomoredescriptionhere.
Responseentity:whenserverreceivethedataandprocesseditsuccessfully,thenreplyATTPHOTO=${XXX},${XXX}represent
forthenumberofthephotobesuccessfullyprocessed,whenanerrorhappen,replythedescriptionoftheerror.
Forexample：
Clinetrequest：
POST/iclock/cdata?SN=5165181600015&table=tabledata&tablename=biodata&count=9HTTP/1.1
Host:58.250.50.81:8011
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Content-Type:application/push;charset=UTF-8
Content-Language:zh-CN
Content-Length:3564
biodatapin=1 no=0 index=0valid=1duress=0 type=8 majorver=5 minorver=0 format=0
tmp=apUBD+cAC44IAAEAAJfKWlBWAQQFAAAAAAAAEAcHAcQAAAA3PJc4PO4W/AxrTnYNXQ7cJ0+ObT0vBE81KyGPkzSHu
h7ul+wP647kWNnMTDA8WMwlanRcNTpzTjc2hzUGZ488FweSBlaN0kY2GdZeNHlVXCsx81nI5M0kZ2YzJD2kMxaWrBIWM9hW
48

XEt4VzlLNP4JzMdLF6OUY5Kn8GPepNRjUp+0Z2BPOkd5STsfeZuXaxaKzU0WvnUk06a2L1PrIu1jzwLvYf3U6wBrBG80yLbMc+g
0DPL9MClyPTCNk50Fzws8xBsN
Serverresponse：
HTTP/1.1200OK
ServerApache-Coyote/1.1isnotblacklisted
Server:Apache-Coyote/1.1
Content-Length:9
Date:Fri,19Oct201806:55:30GMT
biodata=1
49

11.Downloading
11.1 Download cache command
Application：
Theclientobtainsthegeneratedcommandstotheserver
Clientrequest：
GET/iclock/getrequest?SN=${SerialNumber}HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
……
Annotation:
HTTPrequestmethod:GETmethod
URI:/iclock/getrequest
HTTPprotocolversion:1.1
Serverresponse:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=UTF-8
Content-Length:${XXX}
Date:${XXX}
${CmdRecord}
Annotation：
${CmdRecord}:serverresponseentity:commanddata,dataformatasfollowing
C:${CmdID}:$（CmdDesc）${SP}$(CmdDetail)
CmdID:commandid
CmdDesc:Commanddescriptionisdividedintodatacommand,controlcommandandconfigurationcommand.
CmdDetail： Commanddetails
${LF}isusedtoconnectmultiplerecords
Detaileddescriptionoftheserversendingcommandssee[Detaileddescriptionofservercommands]
Forexample：
50

Clientrequest：
GET/iclock/getrequest?SN=3383154200002HTTP/1.1
Cookie:token=1637f0b091af92b0cc66b8eede0ae48e
Host:192.168.213.17:8088
User-Agent:iClockProxy/1.09
Connection:starting
Accept:application/push
Accept-Charset:UTF-8
Accept-Language:zh-CN
Serverresponse:
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=UTF-8
Content-Length:99
Date:Wed,11Jan201701:30:03GMT
C:223:SETOPTIONSIPAddress=192.168.213.222,GATEIPAddress=192.168.213.1,NetMask=255.255.255
51

12. Detailed description of server commands
Iftheserverneedstooperatethedevice,itneedstoformatthecommand,waitforthedevicetomakearequest,thensendthe
commandtothedevice,andreturn[theexecutionresultofthecommand]hasbeenexplainedinUploadCommandReturn
Results.Theformatinwhichtheclientinitiatestherequestandtheserverrespondsisexplainedabove[Downloadthecache
command].Herewefocusontheformatofcommands.
12.1 DATA command
Usingthiscommandwhenoperatethedevicedata.
12.1.1 UPDATE sub command
Addorupdatedatatothedevice,ifthedevicedoesnothavethedataofthisprimarykey,thenadd;otherwise
modifyandupdatetheoriginaldevicedata.
Format：
Singledataformat:
C:${CmdID}:DATA$(SP)UPDATE$(SP)tablename$(SP)fieldname1=value1$(HT)field2=value2$(HT)field3=value3
Mutipledataformat：
C:${CmdID}:DATA$(SP)UPDATE$(SP)tablename$(SP)feildname1=value1$(HT)fieldname2=value2$(HT)field
name3=value3$(LF)
Fieldname4=value4$(HT)fieldname5=value5$(HT)fieldname6=value6
（123isthefirstdata,456istheseconddata,sepreateby$(LF)）
1.Sendinguserinformation
Application：
Serversendspersonneldatatotheclient,whichisusuallyusedtoautomaticallysynchronizeuserinformationtotheclientafter
editingusersontheserver.
Commandformatasfollowing：
Serversendacommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)user$(SP)CardNo=${XXX}$(HT)Pin=${XXX}$(HT)Password=${XXX}$(HT)Group=${XXX}$(
HT)StartTime=${XXX}$(HT)EndTime=${XXX}$(HT)Name=${XXX}$(HT)Privilege=${XXX}
Clientuploadtheresultofexecution:
ID=${CmdID}&return=${XXX}&CMD=DATA
52

Annotation：
User:tablename,meanstheuser
CardNo:cardnumber,cardnumberisunsignedintegerdatastorage,softwaresendingvaluesupporttwoformats
a、Hexadecimaldata，formatis[%02x%02x%02x%02x],representforthe1st、2nd、3rdand4thbytesfromlefttoright,for
example,thecardnumberis123456789，then:Card=[15CD5B07]
b、Stringdata，forexample,thecardnumberis123456789,then:Card=123456789
c、Openone-personmulti-cardfunction(referencethevalueofAccSupportFunList)，thistablefieldisinvalid,storagecard
numberusingone-manmulti-cardprotocol
Pin:useremployeenumber
Password:password
Group:UserGroup,defaulttobegroup1
StartTime:UserValidityStartTime：
IfthevalueofdeviceparameterDateFmtFunOnis1,forexample:StartTime=583512660,StartTimeiscalculated
by[Appendix5]algorithm.
ifthevalueifdeviceparameterDateFmtFunOnis0,formatisYYYYMMDD
valueis0,Indicatesthattheuserhasnostarttimelimit
EndTime:EndtimeofUserValidityPeriod：
IfthevalueofdeviceparameterDateFmtFunOnis1,forexample：EndTime=583512660，EndTimeiscalculatedby
[Appendix5]algorithm.
IfthevalueofdeviceparameterDateFmtFunOnis0,formatisYYYYMMDD
Valueis0,representforthereisnotimelimitationofuserendtime
Name:username,whenthelanguageofthedeviceisChinese,useGB2312coding,whenusingotherlanguage,useUTF-8
coding
Privilege:Userprivilegevalues,valueandmeaningasfollowing
0 Normaluser
2 Registrar
6 Administrators
10 User-defined
14 Superadministrators
${LF}isusedtoconnectmultiplerecords.
Forexample：
Softwaresendanemployeenumberof1,nocard,passwordis234,usergroupisdefault,nosettingsofvalidtime,Userswith
ordinaryuserauthorization.
C:295:DATAUPDATEuserCardNo= Pin=1 Password=234 Group=0StartTime=0EndTime=0 Name=
Privilege=0
Clientuploadssuccessfulexecutionresults:
ID=295&return=0&CMD=DATA
53

2. SendingExtendedUserInformation
Application：
Serversendsextendeduserdatatotheclient,whichisgenerallyusedtoautomaticallysynchronizeuserinformationtotheclient
aftereditingontheserver.
Commandforamtasfollowing：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)extuser$(SP)Pin=${XXX}$(HT)FunSwitch=${XXX}$(HT)FirstName=${XXX}$(HT)LastName
=${XXX}$(HT)PersonalVS=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
Extuser:tablename,representfortheextendeduser
Pin:useremployeenumber
FunSwitch:functionswitch，controleachfunctionbyposition。
00000000000000000000000010001000
Fromlowtohighdigits：
1:Representsextendedlockdrivetime-lengthfunctionswitch
2:Representstemporaryuser(visitor)functionswitch
Forexample:FunSwitch=1（00000001）Representsforopeningthetime-consumingfunctionfortheextendedlockdriver.
FunSwitch=2（00000010）Representsforopeningtemporaryuserfunctions。
FunSwitch=3（00000011）Representsfortheitytoopentemporaryusersandextendlockdrivetime。
FirstName:reserve,notusedyet
LastName:reserve,notusedyet
PersonalVS:PersonalVerification
${LF}isusedtoconnectmultiplerecords.
Forexample：
Serverissuing：
C:500:DATAUPDATEextuserPin=1FunSwitch=1FirstName= LastName= PersonalVS=0
Clientuploadssuccessfulexecutionresults：
ID=500&return=0&CMD=DATA
3.Sendone-personmulti-cardinformation
54

Application：
Theserversendsone-personmulti-cardinformationdatatotheclient,whichisusuallyusedtosynchronizeone-person
multi-cardinformationtotheclientautomaticallyaftereditingontheserver.
Commandformatasfollowing：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)mulcarduser$(SP)Pin=${XXX}$(HT)CardNo=${XXX}$(HT)LossCardFlag=${XXX}$(HT)Card
Type=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
mulcarduser： tablename,representfortheextendeduser
Pin： useremployeenumber
CardNo：cardnumber,StringStorage，Hexadecimalformatstringissutingbythesoftware.Forexample
CardNo=DF349C3BEA5277ED
LossCardFlag： Lostcardmark，0indicatecardusingasusual,1indicatecardlost.
CardType： maincardandsecondarycard，0representformaincard,1representforsecondarycard
${LF}isusedtoconnectmultiplerecords.
Forexample：
Serverissuing：
C:501:DATAUPDATEmulcarduserPin=1CardNo=CC9932DDLossCardFlag=0 CardType=0
Clientuploadssuccessfulexecutionresults：
ID=501&return=0&CMD=DATA
4.IssuingIDCardInformation
Application：
ServersendsIDcardinformationdatatoclient,whichisusuallyusedtoautomaticallysynchronizeIDcardinformationtoclient
aftereditingonserver.
Commandformatasfollowing：
55

Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)identitycard$(SP)Pin=${XXX}$(HT)SN_Num=${XXX}$(HT)ID_Num=${XXX}$(HT)DN_Num
=${XXX}$(HT)Name=${XXX}$(HT)Gender=${XXX}$(HT)Nation=${XXX}$(HT)Birthday=${XXX}$(HT)Valid_Info=${XXX}$(HT)Addr
ess=${XXX}$(HT)Additional_Info=${XXX}$(HT)Issuer=${XXX}$(HT)Photo=${XXX}$(HT)PhotoJPG=${XXX}$(HT)FP_Template1=${
XXX}$(HT)FP_Template2=${XXX}$(HT)Reserve=${XXX}$(HT)Notice=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
identitycard： tablename,meansIDcardinformation
Pin:useremployeenumber
SN_Num：IDcardphysicalcardnumber
ID_Num：IDcardnumber
DN_Num：IDCardSerialNumber(CardManagementNumber)
Name：name
Gender：Gender
Nation：nationcode
0,"Decodingerror"
1,"Han"
2,"Mongolian"
3,"Hui"
4,"Zang"
5,"Uygur"
6,"Miao"
7,"Yi"
8,"Zhuang"
9,"Buyi"
10,"Chaoxian"
11,"Man"
12,"Dong"
13,"Yao"
14,"Bai"
15,"Tujia"
16,"Hani"
17,"Kazak"
18,"Dai"
19,"Li"
20,"Lisu"
56

21,"Wa"
22,"She"
23,"Gaoshan"
24,"Lahu"
25,"Shui"
26,"Dongxiang"
27,"Naxi"
28,"Jingpo"
29,"Kirgiz"
30,"Tu"
31,"Daur"
32,"Mulam"
33,"Qiang"
34,"Blang"
35,"Sara"
36,"Maonan"
37,"Gelo"
38,"Xibo"
39,"Achang"
40,"Pumi"
41,"Tajik"
42,"Nu"
43,"Uzbek"
44,"Russian"
45,"Ewenki"
46,"qDePleiades"
47,"Baoan"
48,"Yugur"
49,"Jing"
50,"Tatar"
51,"Drung"
52,"Oreqen"
53,"Hezhe"
54,"门巴Moinba"
55,"Lhoba"
56,"Jino"
57,"Codeerror"
97,"Others"
98,"Foreigners"
Birthday：birthdate
Valid_Info：validityperiod
Address：address
57

Additional_Info：additionaladdressthatmachinereadable
Issuer：signingandissuingorganization
Photo：EncrypteddataofphotosandconvertedintoBase64datacontentfortransmission.
PhotoJPG：PhotodecryptiondataandconversiontoBase64datacontentfortransmission.
FP_Template1：fingerprint1_Fingerprintfeaturedata
FP_Template2：fingerprint2_Fingerprintfeaturedata
Reserve：Reservedfields
Notice：Remarksinformation
Forexample：
Serverissuing：
C:502:DATAUPDATEidentitycardPin=1 SN_Num=26121292460088826975IDNum=210102199212182xxxx
DNNum= Name=ZhangsanGender=1 Nation=1 Birthday=19911218 ValidInfo=2013091220230912
Address=GuangdongDongguanTangxiaxxxxx AdditionalInfo=Issuer=xxxPoliceoffice Photo=V0xmAH4AMgAA/apmyEd8
PhotoJPG=Y0tKqWNPzyEd8Pn0EhRsgAAjeWPxiUzLaPU1w=
FPTemplate1=QwGIEgELUQAAAAAAAAAAAAAAACgBmnIcAf///////0wZqfwuJK78PzJg/lw
FPTemplate2=QwGIEgEQUAAAAAAAAAAAAAAAADIBmkbyAP///////3UYCPxXQs38qEVW/rpLovwyUBv8WV8Reserve=
Notice=
Clientuploadssuccessfulexecutionresults：
ID=502&return=0&CMD=DATA
5.IssuingofUserAccessControlRights
application：
Serverissuesuseraccessrightstotheclient.Generally,whentheserverissuesusers,itdownloadsalongwithuserinformation.
Commandformatasfollowing：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)userauthorize$(SP)Pin=${XXX}$(HT)AuthorizeTimezoneId=${XXX}$(HT)AuthorizeDoorId
=${XXX}$(HT)DevID=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
58

userauthorize： tablename,meansuseraccesscontrolright
AuthorizeTimezoneId:IDoftheuser'stimerule
AuthorizeDoorId： IDoftheuser'sdoor
Indicateswhichgatesofthedeviceareincludedinthispermission.Thevaluesareobtainedbybinarycoding.Eachgateis
representedbyabinarybit.Ifthebitis1,thegatebelongstothispermission.Thespecificreferenceisasfollows：
1LOCK1；
2LOCK2；
3LOCK1andLOCK2；
4LOCK3；
5LOCK1andLOCK3；
6LOCK2andLOCK3；
7LOCK1、LOCK2andLOCK3；
8LOCK4；
9LOCK1andLOCK4；
10LOCK2andLOCK4；
11LOCK1、LOCK2andLOCK4；
12LOCK3andLOCK4；
13LOCK1、LOCK3andLOCK4；
14LOCK2、LOCK3andLOCK4；
15LOCK1、LOCK2、LOCK3andLOCK4
15Calculatelikethis,thenumberofthesefourdoorare1,2,3,4,then：
1<<(1-1)+1<<(2-1)+1<<(3-1)+1<<(4-1)=15
DevID：devicenumber,AccSupportFunListparametervalue,countvaluefrom0tothe26thtocontrolit.
${LF}isusedtoconnectmultiplerecords.
Forexample：
Serverissuedanuser,whoseemployeenumberis1,timeruleIDis1,gatebelongis1：
C:296:DATAUPDATEuserauthorizePin=1 AuthorizeTimezoneId=1 AuthorizeDoorId=1 DevID=1
Clientuploadssuccessfulexecutionresults：
ID=296&return=0&CMD=DATA
6.Issuingholiday
Application：
59

Serverholidaydatatotheclient,usuallyusedforeditingontheserverandautomaticallysynchronizingholidaydatatotheclient
Commandformatasfollowing：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)holiday$(SP)Holiday=${XXX}$(HT)HolidayType=${XXX}$(HT)Loop=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
holiday：tablename,meansholiday
Holiday：20100101meansJanuary1,2010
HolidayType： holidaytype,onlyas1、2、3,definethemeaningofitsrepresentativeaccordingtoneed。
Loop：1meansanannualcyclewithequalmonthsanddays,2meansyears,monthsanddaysmusttobeequal.
${LF}isusedtoconnectmultiplerecords.
Forexample：
Serverissuing：
C:503:DATAUPDATEholidayHoliday=20100101 HolidayType=1 Loop=1
Clientuploadssuccessfulexecutionresults：
ID=503&return=0&CMD=DATA
7.RuleofIssueTime
Application：
Serverissuestimerulestotheclient,generallyusedforeditingandmodifyingtimerulesontheserverandautomatically
downloadthem.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)timezone$(SP)TimezoneId=${XXX}$(HT)SunTime1=${XXX}$(HT)SunTime2=${XXX}$(HT)
SunTime3=${XXX}$(HT)MonTime1=${XXX}$(HT)MonTime2=${XXX}$(HT)MonTime3=${XXX}$(HT)TueTime1=${XXX}$(HT)TueTi
me2=${XXX}$(HT)TueTime3=${XXX}$(HT)WedTime1=${XXX}$(HT)WedTime2=${XXX}$(HT)WedTime3=${XXX}$(HT)ThuTime1=
${XXX}$(HT)ThuTime2=${XXX}$(HT)ThuTime3=${XXX}$(HT)FriTime1=${XXX}$(HT)FriTime2=${XXX}$(HT)FriTime3=${XXX}$(H
T)SatTime1=${XXX}$(HT)SatTime2=${XXX}$(HT)SatTime3=${XXX}$(HT)Hol1Time1=${XXX}$(HT)Hol1Time2=${XXX}$(HT)Hol1T
ime3=${XXX}$(HT)Hol2Time1=${XXX}$(HT)Hol2Time2=${XXX}$(HT)Hol2Time3=${XXX}$(HT)Hol3Time1=${XXX}$(HT)Hol3Time
2=${XXX}$(HT)Hol3Time3=${XXX}
Clientuploadsexecutionresults：
60

ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
timezone： tablename,valuetimegroup
TimezoneId： timeruleID
SunTime1~SatTime3： FromSundaytoSaturday,threeperiodeveryday.
Hol1Time1~Hol3Time3： 3holidays,everyholidayhas3timeperiod.
Specialdescription： EachtimeperiodconsistsofStartTimeandEndTime,beforeissuetothedevice,thesoftwareisconvertto
aintegerastheappointmentof(StartTime<<16+EndTime,forexample,theconvertedvalueof 8:30~12:00is(830<<16+
1200),thatmeans0x33e04b0
Forexample：
Serverissueatimerule,whichIDis2,timeperiodofMondayis00:01~00:03,timeperiod2is10:00~11:00:
C:307:DATAUPDATEtimezoneTimezoneId=2SunTime1=0SunTime2=0SunTime3=0 MonTime1=65539
MonTime2=65537100MonTime3=0TueTime1=0TueTime2=0TueTime3=0WedTime1=0WedTime2=0WedTime3=0
ThuTime1=0ThuTime2=0ThuTime3=0FriTime1=0FriTime2=0FriTime3=0SatTime1=0SatTime2=0SatTime3=0Hol1Time1=0
Hol1Time2=0Hol1Time3=0Hol2Time1=0Hol2Time2=0Hol2Time3=0Hol3Time1=0Hol3Time2=0Hol3Time3=0
Clientuploadsexecutionresults:
ID=307&return=0&CMD=DATA
8.IssueFingerprintTemplate
application：
Serverissuesfingerprinttemplatetoclient,generallyusedwhenserverissuesuser,ifuserhasfingerprinttemplate,theywill
issuesittoclienttogether.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)templatev10Pin=${XXX}$(HT)FingerID=$(HT)Valid=${XXX}$(HT)Template=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
templatev10： Representsthatthedatatypeisafingerprinttemplate,andthesupportedversionofthefingerprintalgorithm
doesnotexceed10.0.
61

Pin： useremployeenumber
FingerID： Fingernumber，valueisfrom0to9
Valid： Describethevalidityandcoercionlabelingofthetemplate.Themeaningsofvaluesareasfollows：
value description
0 Invalidtemplate
1 Normaltemplate
3 coerciontemplate
Template：whentransferfingerprint,theoriginalbinaryfingerprintneedtobebase64coded.
${LF}isusedtoconnectmultiplerecords.
Forexample：
Serverissueanormalfingerprint,whoseusernumberis1,fingerprintidis6：
C:333:DATAUPDATEtemplatev10Pin=1FingerID=6 Valid=1
Template=Si9TUzIxAAADbG8ECAUHCc7QAAAbbWkBAAAAg5Eac2wNAG4PmwDZAAVjrQAiAIIPWwAzbAIPsgCOAMgOWmy
OAFgPwwBWAI5i2wCUAJsPTACUbF0PrwCqAKIPgGy8AFAPwwAHAINjZADMANQPPADdbKgPjgDhAIAOoGzmADAOlQApAD
JiqwD5ALIOYwAEbasM/wAJAWcPn2wVAYoNhADfAfJhbQAlAdYPCgAkbZ0PbAA2ASAP0Gw4AZQPI2jqbyCDiIW1BQuYSH1i7
Y4XXYE5/d6Xgu24q3p2M/ymh0hngIH19lIorBJt/lI0bg4eU//33jP73D7onn2jDvmapxjD9F9QX4XA/ManEgtvK04TZ3tIFlqVxQBEgd6
C+e9BAGWC3AiC6WSCofgxIEd4mZdKCj8T0eComsm0hGr9H+4NKPCai55NHQmD9bIWXnx79YNfpfkK94RjfiCZAiAvxAIRcMoE
AHYBdLkEA88FhpMEAKvNAzBmAaQLgIhitQQDAhFtXAYAn9z9/icPANEZjMAEmcOuZ3sKAJcdsn53AQQAsCIJ/48LA8QkfcLA
wmavBwPOLf3+/cFGzQCZXHuDwHIHAGcyAJP/UxMA91pbw8MUw//EaVzCOsMQbPpmmmnBwUHCwq3Bb2wVAQe4oHfohcT/
eMHBtREDMYrgRjExK44QA8KPfcPF/8IEwPyvwcBg/xcBwoykG32MwYNneK8HAzmRXsJrwRTF2JPwkMLEwv/CQcDBk8HB/sEIA
J+TVAtZBwDHlxz9VQZshplgfhkBwpyorsHBfpPCg6pna6sKAKqqcMUGwVVQCwCCwFDABFtPYAG/wJPJxwfDwqjAw0cJAKsD/fi
XWFQZAQe+dIdq+sPDgMDCwLvAWmUBr8sQInYHCwPE0UPF/8N2BXsJbKzQHP3AwjrBaGUBrtktfMCuGwJj26lSwUWXB8LAr
XZvZFkYADDcpAjBw8LCw8UGwv2uecH+wEQJxY3lKsD9KXYPAFHnw0b99/z//sEFwFBwAAvpsG3CBcDBrKHDw3rAizrAWJMGA
JLvPcUAVRl9DQinZMDABcDBrsPExsOJUDv/wV4EEKAXF8GOBBO/Khf/xAkQqjLhkvz7/sBmBdWTS+zCVwgQaUoi//+S/0QNEO
NMSlfCrKDBaVJCAM5DAmwBC0VS
Clientreturnsexecutionresults：
ID=333&return=0&CMD=DATA
9.IssuingFirstcardopendoorinformation
Application：
Serverissuethedataoffirstcardopendoortotheclient.Itisgenerallyusedtoautomaticallysynchronizetheopeningdataof
thefirstcardtotheclientaftereditingontheserver.
Commandformat：
62

Serverissuethecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)firstcard$(SP)DoorID=${XXX}$(HT)TimezoneID=${XXX}$(HT)Pin=${XXX}$(HT)DevID=${X
XX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
firstcard： tablename,tableoffirstcardopendoor
Pin：Usernumber
DoorID：doorID
TimezoneID： timezonenumber
DevID：devicenumber,AccSupportFunListparameternumber,valuecontrolfrom0to26th.
${LF}isusedtoconnectmultiplerecords.
Annotation：
Serverissue：
C:504:DATAUPDATEfirstcardDoorID=1 TimezoneID=1 Pin=1 DevID=1
Clientuploadsresultsofsuccessfulexecution：
ID=504&return=0&CMD=DATA
10.Issuemultiplecardopendoorgroupinformation
Application：
Serverissuesmulti-cardopendoorcombinationdatatotheclient,generallyusedforautomaticsynchronizationofmulti-card
open-doorcombinationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)multimcard$(SP)Index=${XXX}$(HT)DoorId=${XXX}$(HT)Group1=${XXX}$(HT)Group2=${
XXX}$(HT)Group3=${XXX}$(HT)Group4=${XXX}$(HT)Group5=${XXX}$(HT)DevID=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
annotation：
63

multimcard： tablename,firstcardopendoortable
Index：Indexes
DoorId：DoorID
Group1： groupnumber1
Group2： groupnumber2
Group3：groupnumber3
Group4： groupnumber4
Group5： groupnumber5
DevID： devicenumber，AccSupportFunListparametervalue,controlfromthe0tothe26th.
${LF}isusedtoconnectmultiplerecords.
Forexample：
Serverissue：
C:505:DATAUPDATEmultimcardIndex=1 DoorId=1 Group1=1 Group2=3 Group3=Group4=Group5=
DevID=1
Clientuploadssuccessfulexecutionresults：
ID=505&return=0&CMD=DATA
11.Issuinglinkagedetailsinformation
Application：
Serverlinkagesdetailsdatatotheclient,generallyusedforautomaticsynchronizationlinkagedetailsdatatotheclientafter
editingontheserver
Commandformat：
Serverissuecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)inoutfun$(SP)Index=${XXX}$(HT)EventType=${XXX}$(HT)InAddr=${XXX}$(HT)OutType=
${XXX}$(HT)OutAddr=${XXX}$(HT)OutTime=${XXX}$(HT)Reserved=${XXX}$(HT)InDevID=${XXX}$(HT)OutDevID=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
inoutfun： tablename,Linkageinformationdetailstable
64

Index：indexes
EventType：Triggerevent
InAddr： AddressoftriggereventdoorIDorIDofassistinput1~4,0meansanylocation
OutType： outputtype 0isdoorlock,1isassistinput
OutAddr：Addressofoutput,doorlockis1~4,assistoutputis1~4
OutTime： outputtime0close,1~254openfornseconds,255alwaysopen
Reserved： reserve,toensurealignment,fourlowbitsareusedtorepresentlinkagetypes(0:doorlinkage,1:readerlinkage,2:
IPClinkage),fourhighbitsareusedtorepresentslockandunlockactionsinoperationtypes(16:lockthedoor,32:unlockthe
door)
InDevID:devicenumber,AccSupportFunListparametervalue,valuecontrolfrom0tothe26th.
OutDevID:devicenumber,AccSupportFunListparametervalule,valuecontrolfrom0tothe26th.
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissue：
C:506:DATAUPDATEinoutfunIndex=1 EventType=204 InAddr=0 OutType=0 OutAddr=1 OutTime=0
Reserved=0 InDevID=14 OutDevID=14
Clientuploadsresultsofsuccessfulexecution：
ID=506&return=0&CMD=DATA
12.SendTimingOutputInformation
Application：
Servertimingoutputinformationdatatotheclient,generallyusedforservereditingautomaticallysynchronizedtimingoutput
informationdatatotheclient
Commandformat：
Serverissuecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)outrelaysetting$(SP)Num=${XXX}$(HT)OutType=${XXX}$(HT)ActionType=${XXX}$(HT)Ti
mezoneId=${XXX}$(HT)DevID=${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
65

outrelaysetting： tablename,meanstimingoutputtable
Num：outputpoint,themainkeynumberofassistoutputattributetable
OutType：0meansthedoor,1meanstheassistoutput
ActionType： 0none、2close、1open
TimezoneId： numberoftimezone
DevID：devicenumber,AccSupportFunListparametervalue,valuecontrolfrom0tothe26th.
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissue：
C:507:DATAUPDATEoutrelaysettingNum=1OutType=1 ActionType=0 TimezoneId=1 DevID=14
Clientuploadsresultsofsuccessfulexecution：
ID=507&return=0&CMD=DATA
13.Issuingofdaylightsavingtimeinformation
Application：
Serverissuesdaylightsavingtimeinformationdatatoclient,generallyusedforautomaticsynchronizationofdaylightsaving
timeinformationdatatocientaftereditingonServer
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DSTSetting$(SP)Year=${XXX}$(HT)StartTime=${XXX}$(HT)EndTime=${XXX}$(HT)Loop=
${XXX}
Clientuploadsexecutionresults：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DSTSetting： tablename,meansthedaylightsavingtimetable
Year：year
StartTime：starttime(Format:MMIIWWHH，meanings：MM-month，II-week，WW-day，HH-hour)
EndTime：endtime(Format:MMIIWWHH，meanings：MM-month，II-week，WW-day，HH-hour)
Loop：loopornot
66

${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissue：
C:508:DATAUPDATEDSTSettingYear=2018 StartTime=03020517 EndTime=08020508 Loop=1
Clientuploadsresultsofsuccessfulexecution：
ID=508&return=0&CMD=DATA
14.Issuingtheinformationofdeviceattribute
Application：
Serverissuesdeviceattributeinformationdatatotheclient,generallyusedforautomaticsynchronizationofdeviceproperty
informationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DevProperty$(SP)ID=${XXX}$(HT)Type=${XXX}$(HT)BusType=${XXX}$(HT)MachineType
=${XXX}$(HT)Address=${XXX}$(HT)Mac=${XXX}$(HT)IPAddress=${XXX}$(HT)SN=${XXX}$(HT)IsMaster=${XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DevProperty： tablename,meansattributetableofthedevice
ID：devicenumber
Type：devicetype(0:DoorUnit,1:Zigbeelock,2:host:BioCom48),allare0currently
BusType：Bustype(0:485ABus,1:485BBus2:ZIGBEEBus,3:TCP/IP)
MachineType: machinetype,see[appendix7]
Address：Addressofthedevice
Mac： MACaddressofthedevice
IPAddress:IPaddressofthedevice
SN： serialnumberofthedevice
IsMaster：hostornot，0：host，1：slavemachine
${LF}isusedtoconncetmultiplerecords.
67

Forexample：
Serverissue：
C:509:DATAUPDATEDevPropertyID=14Type=0 BusType=0 MachineType=28 Address=0 Mac=
IPAddress=192.168.223.222 SN=DDG7050067042500078 IsMaster=0
Clientuploadsresultsofsuccessfulexecution:
ID=509&return=0&CMD=DATA
15.Issuingtheparameterinformationofdevice
Application：
Serverissuesdeviceparameterinformationdatatotheclient,generallyusedforautomaticsynchronizationofdeviceparameter
informationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DevParameters$(SP)ID=${XXX}$(HT)Name=${XXX}$(HT)Value=${XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DevParameters： tablename,meansdeviceparametertable
ID：devicenumber
Name：parametername,see[appendix12]
Value:parametervalue
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissue：
C:510:DATAUPDATEDevParametersID=14 Name=IsSupportReaderEncryptValue=0
Clientuploadsresultsofsuccessfulexecution：
ID=510&return=0&CMD=DATA
16.Issuingtheattributeinformationofdoor
Application：
68

Serverissuesgateattributeinformationdatatotheclient,generallyusedforautomaticsynchronizationofgateattribute
informationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuethecommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DoorProperty$(SP)ID=${XXX}$(HT)DevID=${XXX}$(HT)Address=${XXX}$(HT)Disable=${X
XX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DoorProperty:tablename,doorattributetable
ID：doorID
DevID： numberoftheslavedevice
Address：relayofthelock1：LOCK12：LOCK23：LOCK34：LOCK4
Disable:Enableordisable：0：Enable1：disable
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:511:DATAUPDATEDoorPropertyID=1DevID=14 Address=1 Disable=0
Clientuploadsresultsofsuccessfulexecution：
ID=511&return=0&CMD=DATA
17.Issuingthedoorparameterinformation
Application：
Serverissuesdoorparameterinformationdatatotheclient,generallyusedforeditingontheserverandautomatically
synchronizingdoorparameterinformationdatatotheclient
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DoorParameters$(SP)ID=${XXX}$(HT)Name=${XXX}$(HT)Value=${XXX}$(HT)DevID=${X
XX}
69

Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DoorParameters： tablename,meanstheparametertableofthedoor
ID： doorID
Name：parametername,see[appendix]
Value：valueofparameter
DevID:numberofdeviceattribute
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:512:DATAUPDATEDoorParametersID=1 Name=MaskFlag Value=0DevID=14
Clientuploadsresultsofsuccessfulexecution：
ID=512&return=0&CMD=DATA
18.Issuingtheattributeinformationofreader
Application：
Serverissuesreaderattributeinformationdatatotheclient,generallyusedforautomaticsynchronizationofreaderattribute
informationdatatotheclientaftereditingontheserver
Commandformat：
Serverissues：
C:${CmdID}:DATA$(SP)UPDATE$(SP)ReaderProperty$(SP)ID=${XXX}$(HT)DoorID=${XXX}$(HT)Type=${XXX}$(HT)Address=${
XXX}$(HT)IPAddress=${XXX}$(HT)Port=${XXX}$(HT)MAC=${XXX}InOut=${XXX}$(HT)Disable=${XXX}$(HT)VerifyType=${XXX}$(
HT)Multicast=${XXX}$(HT)DevID=${XXX}$(HT)OfflineRefuse=${XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
ReaderProperty： tablename,meansattributetableofreader
ID：numberofreaders
70

DoorID：numberofdoors
Type:readertype,binarybitcomputing（0：noreaderused，1：485reader，2：Wiegandreader，3： 485readerorWiegand
reader，4：networkreader，8：zigbeereader）
Address:addressofthereader,fortheaddressofWiegreaderand485reader
IPAddress： aderessofreaderIP
Port： readerport
MAC： MACaddressofreader
InOut:inandoutreader，0：in，1：out
Disable：enableanddisable：0：enable1：disable
VerifyType： verificationmodeofreader
Multicast： addressofmticast
DevID:numberofthedevice
OfflineRefuse： Offlinetrafficornot，0：normaltraffic，1：trafficrefuse
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissue：
C:513:DATAUPDATEReaderPropertyID=1 DoorID=1 Type=2 Address=1 IPAddress= Port=4376 MAC=
InOut=0Disable=0 VerifyType=0 Multicast= DevID=14 OfflineRefuse=0
Clientuploadsresultsofsuccessfulexecution：
ID=513&return=0&CMD=DATA
19.Issuingparameterinformationofreader
Application：
Serverissuesreaderparameterinformationdatatotheclient,generallyusedforautomaticsynchronizationofreaderparameter
informationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuescommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)ReaderParameters$(SP)ID=${XXX}$(HT)DevID=${XXX}$(HT)Name=${XXX}$(HT)Value=${
XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
71

Note：
ReaderParameters： tablename,meanstheparameterofreader
ID： readernumber
DevID： devicenumber
Name：parametername,see[appendix11]
Value：parametervalue
${LF}isusedtoconncetmultiplerecords
Forexample：
Serverissues：
C:514:DATAUPDATEReaderParametersID=1DevID=1Name=MaskFlag Value=1
Clientuploadsresultsofsuccessfulexecution：
ID=514&return=0&CMD=DATA
20.Issuingassistinputattributeinformation
Application：
Server-assistedinputattributeinformationdatatotheclient,generallyusedforautomaticsynchronizationofauxiliaryinput
attributeinformationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuescommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)AuxIn$(SP)ID=${XXX}$(HT)DevID=${XXX}$(HT)Address=${XXX}$(HT)Disable=${XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
AuxIn： tablename,meansattributetableofassistinput
ID：assistinputID
DevID：numberofthedevice
Address：assistinput1：AuxIn12：AuxIn2
Disable： enableordisable：0：enable1：disable
72

${LF}isusedtoconncetmultiplerecords.
Annotation：
Serverissues：
C:515:DATAUPDATEAuxInID=1 DevID=14 Address=1 Disable=0
Clientuploadsresultsofsuccessfulexecution：
ID=515&return=0&CMD=DATA
21.Issuingassistoutputattributeinformation
Application：
Server-assistedoutputofattributeinformationdatatotheclient,generallyusedforautomaticallysynchronizingtheoutputof
attributeinformationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuescommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)AuxOut$(SP)ID=${XXX}$(HT)DevID=${XXX}$(HT)Address=${XXX}$(HT)Disable=${XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
AuxOut： tablename,meansattributetableofassistoutput
ID： assistoutputID
DevID：devicenumber
Address：relayofassistoutput1：AuxOut1
Disable：enableordisable：0：enable1：disable
${LF}isusedtoconncetmultiplerecords
Forexample：
Serverissue：
C:516:DATAUPDATEAuxOutID=1 DevID=14 Address=1 Disable=0
Clientuploadsresultsofsuccessfulexecution：
ID=516&return=0&CMD=DATA
73

22.IssuingthedefaultWiegandformatinformation
Application：
ServerdefaultWiegandformatinformationdatatotheclient,generallyusedforservereditingafterautomaticsynchronization
ofdefaultWiganformatinformationdatatotheclient
Commandformat：
Serverissuescommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DefaultWGFormat$(SP)ID=${XXX}$(HT)CardBit=${XXX}$(HT)SiteCode=${XXX}$(HT)For
matName=${XXX}$(HT)CardFormat=${XXX}
Clientuploadtheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation:
DefaultWGFormat： tablename,meansthedefaultWiegandformattable
ID：indexed
CardBit：numberofbit
SiteCode：sitecode
FormatName： customnameofWiegand
CardFormat： Wiegandformat
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:517:DATAUPDATEDefaultWGFormatID=2 CardBit=26 SiteCode=0 FormatName=Wiegand26
CardFormat=pccccccccccccccccccccccccp:eeeeeeeeeeeeeooooooooooooo
Clientuploadsresultsofsuccessfulexecution：
ID=517&return=0&CMD=DATA
23.IssuingWiegandformatinformation
Application：
ServerWiganformatinformationdatatotheclient,generallyusedforeditingontheserverandautomaticallysynchronizing
Wiganformatinformationdatatotheclient
74

Commandformat：
Serverissuescommand：
C:${CmdID}:DATA$(SP)UPDATE$(SP)WGFormat$(SP)ID=${XXX}$(HT)CardBit=${XXX}$(HT)SiteCode=${XXX}$(HT)FormatNam
e=${XXX}$(HT)CardFormat=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
WGFormat： tablename,meansWiegandformattable
ID：indexes
CardBit：numberofbits
SiteCode：sitecode
FormatName：customnameofWiegand
CardFormat： Wiegandformat
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:518:DATAUPDATEWGFormatID=2CardBit=26 SiteCode=0 FormatName=Wiegand26
CardFormat=pccccccccccccccccccccccccp:eeeeeeeeeeeeeooooooooooooo
Clientuploadsresultsofsuccessfulexecution：
ID=518&return=0&CMD=DATA
24.IssuingWiegandformatinformationofWiegandreader
Application：
TheWiegandformatinformationdatacorrespondingtotheWiegandheaderoftheserverissenttotheclient,whichisusually
usedtoautomaticallysynchronizetheWiegandformatinformationdatacorrespondingtotheWiegandheadertotheclient
aftereditingontheserver.
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)ReaderWGFormat$(SP)ReaderID=${XXX}$(HT)DevID=${XXX}$(HT)WGFormatID=${XXX}$
(HT)ParityVerifyDisable=${XXX}$(HT)ReversalType=${XXX}
75

Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
ReaderWGFormat： tablename,WiegandformattableofWiegandreader
ReaderID：readerID
DevID： devicenumber,AccSupportFunListparametervalue，valuecontrolfrom0tothe26th.
WGFormatID：indexfortheWiegandformattable
ParityVerifyDisable：Paritycheckdisabled，1：disables，0：enabled
ReversalType：1:ThewholeBitbitflip,2:0and1takeinverse,3:highandlowbyteexchangelocation,4:Singlebytehigh-lowbit
swapposition
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:519:DATAUPDATEReaderWGFormatReaderID=1DevID=14 WGFormatID=2 ParityVerifyDisable=0
ReversalType=0
Clientuploadsresultsofsuccessfulexecution：
ID=519&return=0&CMD=DATA
25.Issuinginputcontrolinformation(limitedbytime)
application：
Serverinputcontrol(limitedbytime)informationdatatotheclient,generallyusedforautomaticsynchronousinputcontrol
(limitedbytime)informationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)InputIOSetting$(SP)Number=${XXX}$(HT)InType=${XXX}$(HT)TimeZoneId=${XXX}$(HT)
DevID=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
76

InputIOSetting： tablename,meansinputcontrol(limitedbytime)table
Number：inputnumber,thedoornumberornumberinassistinputattributetable.
InType：0： outbutton，1： assistinput
TimeZoneId：timezonenumber
DevID：devicenumber，AccSupportFunListparametervalue,valuecontrolfrom0tothe26th.
${LF}isusedtoconncetmultiplerecords
Forexample：
Serverissue：
C:520:DATAUPDATEInputIOSettingNumber=1 InType=0 TimeZoneId=1 DevID=14
Clientuploadsresultsofsuccessfulexecution：
ID=520&return=0&CMD=DATA
26.Issuingverificationmethodinformationindifferenttime
Application：
Servervalidationinformationdataindifferenttimeperiodstotheclient,generallyusedtoautomaticallysynchronizevalidation
informationdataindifferenttimeperiodstotheclientaftereditingontheserver
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DiffTimezoneVS$(SP)TimezoneID=${XXX}$(HT)SunTime1=${XXX}$(HT)SunTime1VSUser
=${XXX}$(HT)SunTime1VSDoor=${XXX}$(HT)SunTime2=${XXX}$(HT)SunTime2VSUser=${XXX}$(HT)SunTime2VSDoor=${XXX}
$(HT)SunTime3=${XXX}$(HT)SunTime3VSUser=${XXX}$(HT)SunTime3VSDoor=${XXX}$(HT)MonTime1=${XXX}$(HT)MonTime
1VSUser=${XXX}$(HT)MonTime1VSDoor=${XXX}$(HT)MonTime2=${XXX}$(HT)MonTime2VSUser=${XXX}$(HT)MonTime2VSD
oor=${XXX}$(HT)MonTime3=${XXX}$(HT)MonTime3VSUser=${XXX}$(HT)MonTime3VSDoor=${XXX}$(HT)TueTime1=${XXX}$(
HT)TueTime1VSUser=${XXX}$(HT)TueTime1VSDoor=${XXX}$(HT)TueTime2=${XXX}$(HT)TueTime2VSUser=${XXX}$(HT)TueTi
me2VSDoor=${XXX}$(HT)TueTime3=${XXX}$(HT)TueTime3VSUser=${XXX}$(HT)TueTime3VSDoor=${XXX}$(HT)WedTime1=${
XXX}$(HT)WedTime1VSUser=${XXX}$(HT)WedTime1VSDoor=${XXX}$(HT)WedTime2=${XXX}$(HT)WedTime2VSUser=${XXX}
$(HT)WedTime2VSDoor=${XXX}$(HT)WedTime3=${XXX}$(HT)WedTime3VSUser=${XXX}$(HT)WedTime3VSDoor=${XXX}$(HT)
ThuTime1=${XXX}$(HT)ThuTime1VSUser=${XXX}$(HT)ThuTime1VSDoor=${XXX}$(HT)ThuTime2=${XXX}$(HT)ThuTime2VSUs
er=${XXX}$(HT)ThuTime2VSDoor=${XXX}$(HT)ThuTime3=${XXX}$(HT)ThuTime3VSUser=${XXX}$(HT)ThuTime3VSDoor=${XX
X}$(HT)FriTime1=${XXX}$(HT)FriTime1VSUser=${XXX}$(HT)FriTime1VSDoor=${XXX}$(HT)FriTime2=${XXX}$(HT)FriTime2VSU
ser=${XXX}$(HT)FriTime2VSDoor=${XXX}$(HT)FriTime3=${XXX}$(HT)FriTime3VSUser=${XXX}$(HT)FriTime3VSDoor=${XXX}$(
HT)SatTime1=${XXX}$(HT)SatTime1VSUser=${XXX}$(HT)SatTime1VSDoor=${XXX}$(HT)SatTime2=${XXX}$(HT)SatTime2VSU
ser=${XXX}$(HT)SatTime2VSDoor=${XXX}$(HT)SatTime3=${XXX}$(HT)SatTime3VSUser=${XXX}$(HT)SatTime3VSDoor=${XXX}
$(HT)Hol1Time1=${XXX}$(HT)Hol1Time1VSUser=${XXX}$(HT)Hol1Time1VSDoor=${XXX}$(HT)Hol1Time2=${XXX}$(HT)Hol1Ti
77

me2VSUser=${XXX}$(HT)Hol1Time2VSDoor=${XXX}$(HT)Hol1Time3=${XXX}$(HT)Hol1Time3VSUser=${XXX}$(HT)Hol1Time3V
SDoor=${XXX}$(HT)Hol2Time1=${XXX}$(HT)Hol2Time1VSUser=${XXX}$(HT)Hol2Time1VSDoor=${XXX}$(HT)Hol2Time2=${XX
X}$(HT)Hol2Time2VSUser=${XXX}$(HT)Hol2Time2VSDoor=${XXX}$(HT)Hol2Time3=${XXX}$(HT)Hol2Time3VSUser=${XXX}$(H
T)Hol2Time3VSDoor=${XXX}$(HT)Hol3Time1=${XXX}$(HT)Hol3Time1VSUser=${XXX}$(HT)Hol3Time1VSDoor=${XXX}$(HT)Hol
3Time2=${XXX}$(HT)Hol3Time2VSUser=${XXX}$(HT)Hol3Time2VSDoor=${XXX}$(HT)Hol3Time3=${XXX}$(HT)Hol3Time3VSUs
er=${XXX}$(HT)Hol3Time3VSDoor=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DiffTimezoneVS： tablename,meanstheverificationmethodtableindifferenttime
TimezoneID：timezone
SunTime1~SatTime3： FromSundaytoSaturday,3timeperiodeveryday.
Hol1Time1~Hol3Time3： 3holiday,everyholidayhas3timeperiod.
SunTime1VSUser~SatTime3VSUser： FromSundaytoSaturday,3timeperiodeveryday,verificationmethodisdifferentfor
differentuser
Hol1Time1VSUser~Hol3Time3VSUser： 3holiday,3timeperiodeveryholiday,verificationisdifferentfordifferentuser
SunTime1VSDoor~SatTime3VSDoor： FromSundaytoSaturday,3timeperiodeveryday,verificationmethodisdifferentfor
differentdoor
Hol1Time1VSDoor~Hol3Time3VSDoor： 3holiday,3timeperiodeveryholiday，verificationmethodisdifferentfordifferent
door
Specialdescription： everytimeperiodhasStartTimeandEndTime，issueittothedevice,accordingto
(StartTime<<16+EndTime)converttoainteger,forexample8:30~12:00theconvertvalueis(830<<16+1200)，thatmeans
0x33e04b0
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:521:DATAUPDATEDiffTimezoneVSTimezoneID=1 SunTime1=2359 SunTime1VSUser=255
SunTime1VSDoor=255 SunTime2=0 SunTime2VSUser=255 SunTime2VSDoor=255 SunTime3=0 SunTime3VSUser=255
SunTime3VSDoor=255 MonTime1=2359 MonTime1VSUser=7 MonTime1VSDoor=5 MonTime2=0
MonTime2VSUser=255 MonTime2VSDoor=255 MonTime3=0 MonTime3VSUser=255 MonTime3VSDoor=255
TueTime1=2359 TueTime1VSUser=255 TueTime1VSDoor=255 TueTime2=0 TueTime2VSUser=255
TueTime2VSDoor=255 TueTime3=0 TueTime3VSUser=255 TueTime3VSDoor=255 WedTime1=2359
WedTime1VSUser=255 WedTime1VSDoor=255 WedTime2=0 WedTime2VSUser=255 WedTime2VSDoor=255
WedTime3=0 WedTime3VSUser=255 WedTime3VSDoor=255 ThuTime1=2359 ThuTime1VSUser=255
ThuTime1VSDoor=255 ThuTime2=0 ThuTime2VSUser=255 ThuTime2VSDoor=255 ThuTime3=0
78

ThuTime3VSUser=255 ThuTime3VSDoor=255 FriTime1=2359 FriTime1VSUser=255 FriTime1VSDoor=255 FriTime2=0
FriTime2VSUser=255 FriTime2VSDoor=255 FriTime3=0 FriTime3VSUser=255 FriTime3VSDoor=255 SatTime1=2359
SatTime1VSUser=255 SatTime1VSDoor=255 SatTime2=0 SatTime2VSUser=255 SatTime2VSDoor=255 SatTime3=0
SatTime3VSUser=255 SatTime3VSDoor=255 Hol1Time1=2359 Hol1Time1VSUser=255Hol1Time1VSDoor=255
Hol1Time2=0Hol1Time2VSUser=255Hol1Time2VSDoor=255Hol1Time3=0Hol1Time3VSUser=255Hol1Time3VSDoor=255
Hol2Time1=2359 Hol2Time1VSUser=255Hol2Time1VSDoor=255Hol2Time2=0Hol2Time2VSUser=255
Hol2Time2VSDoor=255Hol2Time3=0Hol2Time3VSUser=255Hol2Time3VSDoor=255Hol3Time1=2359
Hol3Time1VSUser=255Hol3Time1VSDoor=255Hol3Time2=0Hol3Time2VSUser=255Hol3Time2VSDoor=255Hol3Time3=0
Hol3Time3VSUser=255Hol3Time3VSDoor=255
Clientuploadsresultsofsuccessfulexecution：
ID=521&return=0&CMD=DATA
27.Issuingtheverificationmethodinformationofdoorindifferenttimeperiod
Application：
Serverdoorvalidationinformationdataindifferenttimeperiodstotheclient,generallyusedforeditingontheserverafter
automaticsynchronizationdoorvalidationinformationdataindifferenttimeperiodstotheclient
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)DoorVSTimezone$(SP)DoorID=${XXX}$(HT)TimezoneID=${XXX}$(HT)DevID=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DoorVSTimezone： tablename,meanstheverificationmethodtableindifferentdoor
DoorID： doornumber
TimezoneID： DiffTimezoneVS
DevID：devicenumber，AccSupportFunListparametervalue,valuecontrolfrom0tothe26th.
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:522:DATAUPDATEDoorVSTimezoneDoorID=4 TimezoneID=1 DevID=14
Clientuploadsresultsofsuccessfulexecution：
79

ID=522&return=0&CMD=DATA
28.Issuingverificationmethodinformationofdifferentuserindifferenttime
Application：
Servervalidationmodeinformationdatatotheclientindifferenttimeintervals,generallyusedtoautomaticallysynchronize
differenttimeintervalsvalidationmodeinformationdatatotheclientaftereditingontheserver
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA$(SP)UPDATE$(SP)PersonalVSTimezone$(SP)PIN=${XXX}$(HT)DoorID=${XXX}$(HT)TimezoneID=${XXX}$(H
T)DevID=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
PersonalVSTimezone： tablename,meansdifferentverificationmethodfordifferentuser
PIN：employeenumberoftheuser
DoorID：doornumber
TimezoneID：corrsspondingDiffTimezoneVS
DevID： devicenumber，AccSupportFunListparametervalue,valuecontrolfrom0tothe26th.
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:523:DATAUPDATEPersonalVSTimezonePIN=1 DoorID=4 TimezoneID=1 DevID=14
Clientuploadstheresultofexecution：
ID=523&return=0&CMD=DATA
29.IssuingSuperUserAuthorizationInformation
Application：
Serversuperuserprivilegeinformationdatatotheclient,generallyusedtoautomaticallysynchronizesuperuserprivilege
informationdatatotheclientaftereditingontheserver
80

Commandformat：
Serverissuescommandsf：
C:${CmdID}:DATA$(SP)UPDATE$(SP)SuperAuthorize$(SP)Pin=${XXX}$(HT)DoorID=${XXX}$(HT)DevID=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
SuperAuthorize：tablename， superuserauthorizationtable
Pin：useremployeenumber
DoorID：doornumber
DevID：devicenumber，AccSupportFunListparametervalue，valuecontrolfrom0tothe26th。
${LF}isusedtoconncetmultiplerecords.
Forexample：
Serverissues：
C:524:DATAUPDATESuperAuthorizePin=1 DoorID=4 DevID=14
Clientuploadsresultsofsuccessfulexecution：
ID=524&return=0&CMD=DATA
30.Issuingcomparisonphoto
Serverissuescomparisonphoto
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA${SP}UPDATE${SP}biophoto${SP}PIN=${XXX}${HT}Type=${XXX}${HT}Size=${XXX}${HT}Content=${XXX}${H
T}Format=${XXX}${HT}Url=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
PIN=${XXX}：useremployeenumber
Type=${XXX}：Biometrictypes：
81

Value meaning
0universal
1fingerprint
2face(nearinfrared)
3voiceprint
4iris
5retina
6palmprint
7fingervein
8palm
9lightvisibleface
Size=${XXX}： LengthofBinaryDataofBiometricPicturesafterBase64Encoding。
Content=${XXX}：whentransferbiometricpictures,originalbinarybiometricphotobase64coded.
Url=${XXX}：storeaddressofserverfile,onlyjpgformatissuport
Format=${XXX}：issuemethod，0：base64method,1：urlmethod.
${LF}isusedtoconncetmultiplerecords.
Note：
WhenUrlisarelativepath,sendtherelativepathdirectly.
31.issuinguserphoto
Application：
Issuinguserphotofromserver
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA${SP}UPDATE${SP}userpic${SP}pin=${XXX}${HT}size=${XXX}${HT}content=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
pin=${XXX}： useremployeenumber
size=${XXX}：thelengthofuserphotobinarydataafterbase64coded
content=${XXX}：whentransferuserphoto,theoriginalbinarybiometricpicturesneedtobebase64coded.
${LF}isusedtoconncetmultiplerecords.
82

Forexample：
Serverissues：
C:524:DATAUPDATEuserpicpin=2size=138620
content=/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBA
QEBAQEBAQ
EBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ
EBAQEBAQEBAQEBAQEBAQEBAQ
EBAQEBAQEBAQH/wAARCAGQAoADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQ......
Clientuploadsresultsofsuccessfulexecution：
ID=524&return=0&CMD=DATA
12.1.2 DELETE Sub Command
Application：
Usedinsoftwaretocontrolanddeletedataindevices,suchasusers,fingerprinttemplates,etc
Format：
C:$(CmdID):DATA$(SP)DELETE$(SP)$(TableName)$(SP)$(Cond)
Annotation：
$(Cond):Deletethelistofconditionsinthefollowingformat：
Conditionfieldname1=value1$(HT)Conditionfieldname2=value 2$(HT)Conditionfieldname3=value3
Whenthedeletionconditionlistis*itmeansemptytable；Whentherearemorethanonedeletionconditionlist,the
relationshipbetweenmultipleconditionsis"and"
$(LF)isusedtosepreatemultipleconditions.
1. DeleteUserInformation
Application：
Usedtodeleteauserordeleteallusers
Foramt：
Serverissuescommands：
C:$(CmdID):DATA$(SP)DELETE$(SP)user$(SP)$(Cond)
83

Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
user： tablename,userinformation
$(Cond):usuallyusePin=x”representfordeletingtheuserwhoseemployeenumberisx,oruse“*”representfordeletealluser
Specialdescription:
Whenaserverdeletesauser,itcandeletethecorrespondingauthenticationmethodsandaccesscontrolrightsatthesame
time.Therefore,whentheserversendsthecommandtodeleteuserinformation,itoftenneedstodeleteaccesscontrolrights
anddeletethecorrespondingauthenticationmethods(suchasfingerprints).
Forexample：
deletetheuserwhoseusernumberis1（deletealldatathatcontainsuser-relatedinformation）:
C:335:DATADELETEuserauthorizePin=1
C:336:DATADELETEtemplatev10Pin=1
C:337:DATADELETEuserPin=1
（Amongthem,thefirstandsecondcommandsaretodeleteaccesscontrolrightsandfingerprinttemplaterespectively,and
thelastcommandistodeleteusers.）
Clientreturnsexecutionresults：
ID=335&return=0&CMD=DATA
ID=336&return=0&CMD=DATA
ID=337&return=0&CMD=DATA
2.DeleteExtendedUserInformation
Application：
Usuallyusedtodeleteanextendeduserinformationortodeleteallextendeduserinformation
Format：
Serverissuescommands：
C:$(CmdID):DATA$(SP)DELETE$(SP)extuser$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
84

extuser： tablename,meansextendeduserinformation
$(Cond):usuallyuse“Pin=x”representfordeletetheuserwhoseusernumberisx,oruse“*”representfordeletealluserextended
information
Forexample：
deletetheextendeduserinformationofusernumber1：
C:337:DATADELETEextuserPin=1
Clientuploadstheresultofexecution：
ID=337&return=0&CMD=DATA
3.Deleteone-personmulti-carddata
Application：
Usuallyusedtodeleteoneperson'smulti-carddataordeletealloneperson'smulti-carddata
Format：
Serverissuescommands：
C:$(CmdID):DATA$(SP)DELETE$(SP)mulcarduser$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
mulcarduser： tablename,oneperson'smulti-carddata
$(Cond):usePin=x”representfordeletingtheoneperson'smulti-carddatawhoseemployeenumberisx,oruse“*”representfor
deletealloneperson'smulti-carddata
Forexample：
deleteoneperson'smulti-carddatausernumberis1：
C:337:DATADELETEmulcarduserPin=1
Clientuploadstheresultofexecution：
ID=337&return=0&CMD=DATA
4.DeleteUserAccessControlAuthority
85

Application：
Itisoftenusedtodeleteauser'saccesscontrolrightstogetheraftertheserverdeletesaperson.
Format：
Serverissuescommands：
C:(CmdID):DATA$(SP)DELETE$(SP)userauthorize$(SP）$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
userauthorize： tablename,useraccesscontrolauthority
$(Cond):usePin=x”representfordeletingtheaccesscontrolrightswhoseemployeenumberisx,oruse“*”representfordelete
allaccesscontrolrightsofuser.
Forexample：
deletetheaccesscontrolrightwhoseusernumberis1
C:335:DATADELETEuserauthorizePin=1
Clientuploadstheresultofexecution：
ID=335&return=0&CMD=DATA
5.DeleteAccessControlRecords
Application：
Commonlyusedtoclearallentranceguardrecordsofequipment。
Format：
Serverissuescommands：
C:(CmdID):DATA$(SP)DELETE$(SP)transaction$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
86

transaction： tablename,accessrecords
$(Cond)：use*representforallrecords
Forexample：
deleteallaccesscontrolrecords：
C:123:DATADELETEtransaction*
Clientuploadstheresultofexecution：
ID=123&return=0&CMD=DATA
6.DeleteFingerTemplate
Application：
Deletethefingerprinttemplateofthedevice.Generally,itisusedtodeleteafingerprinttemplatedesignatedbyauserofa
devicebyaserveraloneortodeleteauserbyconnectingthefingerprinttemplate.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)templatev10$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
templatev10:tablename,meansuserfingerprinttemplate
$(Cond):usePin=xrepresentfordeletethefingerprinttemplatewhoseemployeenumberisx,FingerID=xcanbegroupedand
deletespecificfingerprinttemplate.
Oruse“*”representfordeleteallusers
Forexample：
deletethetemplatewhoseusenumberis1,andfingertemplateis6：
C:342:DATADELETEtemplatev10Pin=1FingerID=6
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
7.DeleteHoliday
87

Application：
Itisoftenusedtoremoveallholidaysfromthedevice.
Format：
Serverissuescommands：
C:(CmdID):DATA$(SP)DELETE$(SP)holiday$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
holiday： tablename,meansholiday
$(Cond)：use*representforallholiday
Forexample：
Deleteallholidays：
C:123:DATADELETEholiday*
Clientuploadstheresultofexecution：
ID=123&return=0&CMD=DATA
8.DeleteTimePeriod
Application：
Usuallyusedtodeletedataforacertainperiodoftimeortodeletedataforallperiodsoftime.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)timezone$(SP)$(Cond)
Clientuploadstheresultofexecutio：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
holiday： tablename,meanstimeperiod
88

$(Cond):useTimezoneId=xrepresentfordeletethetimeperiodofTimezoneIdisx
Oruse“*”representfordeletealltimeperiod.
Forexample：
deletetimeperiodwhichtimeperiodIDis1：
C:342:DATADELETEtimezoneTimezoneId=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
9.DeleteFirstCardOpenDoor
Application：
Usuallyusedtodeleteafirstcardopeningdataordeleteallfirstcardopeningdata
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)firstcard$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
firstcard： tablename,meansfirstcatdopeningdoor
$(Cond):DoorID=xrepresentfordeletethefirstcardopendoordataDoorIDisx
Pin=xrepresentfordeletethefirstcardopeningdataPinisx
Use“*”representfordeleteallfirstcarddata.
Forexample：
Deletethefirstcarddata,DoorIDis1orPinis1：
C:342:DATADELETEfirstcardDoorID=1
C:343:DATADELETEfirstcardPin=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
ID=343&return=0&CMD=DATA
10.DeleteMultipleCardOpening
89

Application：
Usuallyusedtodeleteamulti-cardopendataordeleteallmulti-cardopendata
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)multimcard$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
multimcard： tablename,muti-cardopeningtable
$(Cond):Index=xrepresentfordeletemulti-cardopeningdata,Indexisx
Use“*”representfordeleteallmuti-cardopeningdata
Forexample：
Deletemuti-cardopeningdata,Indexis1：
C:342:DATADELETEmultimcardIndex=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
11.DeleteLinkageDetails
Application：
Commonlyusedtodeletealinkagedetaildataortodeletealllinkagedetailsdata
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)inoutfun$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
inoutfun： tablename,meanslinkagedetailstable
90

$(Cond):Index=xrepresentfordeletemulti-cardopeningdata,Indexisx
Use“*”representfordeleteallmulti-cardopeningdata.
Forexample：
Deletelinkagedetailinformationdata,Indexis1：
C:342:DATADELETEinoutfunIndex=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
12.DeleteTimingOutput
Application：
Commonlyusedtodeleteacertaintimingoutputdataordeletealltimingoutputdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)outrelaysetting$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
outrelaysetting： tablename,meanstimingoutputtable
$(Cond):Num=xrepresentfortimingoutputdata,Numisx
use“*”representfordeletealltimingoutputdata
Forexample：
deletealltimingoutputdata：
C:342:DATADELETEoutrelaysettingNum=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
13.DeleteDaylight-savingtime
Application：
91

Usedtodeletealldaylitht-savingdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DSTSetting$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DSTSetting：tablename，daylight-savingtime
$(Cond):use“*”representfordeletealldaylight-savingtimedata
Forexample：
deletetimingoutputdata,Numis1：
C:342:DATADELETEDSTSetting*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
14.DeleteDeviceAttribute
Application：
Usedtodeletealldeviceattributedata
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DevProperty$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DevProperty： tablename， meansattributetableofthedevice
$(Cond):use“*”representfordeleteallattributedataofthedevice.
92

Forexample：
deleteallattributedataofthedevice：
C:342:DATADELETEDevProperty*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
15.DeletetheDeviceParameter
Application：
Usedtodeletealldeviceparameterdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DevParameters$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DevParameters:tablename,meanstheparametertableofdevice
$(Cond):use“*”representfordeleteallparameterdataofthedevice
Forexample：
Deletealldeviceparameterdata：
C:342:DATADELETEDevParameters*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
16.DeleteDoorAttribute
Application：
Usedtodeletealldoorattribute.
Format：
93

Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DoorProperty$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DoorProperty：tablename,meansdoorattribute
$(Cond):use“*”representfordeletealldoorattributedata.
Forexample：
Deletealldoorattributedata：
C:342:DATADELETEDoorProperty*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
17.DeleteDoorParameter
Application：
Usedtodeletealldoorparameterdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DoorParameters$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DoorParameters：tablename,meansdoorparametertable
$(Cond):use“*”representfordeletealldoorparameterdata
Forexample：
Deletealldoorparameterdata：
C:342:DATADELETEDoorParameters*
94

Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
18.DeleteReaderAttribute
Application：
Usedtodeleteallreaderattributedata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)ReaderProperty$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
ReaderProperty：tablename,meansreaderattributetable
$(Cond):use“*”representfordeleteallreaderattributedata
Forexample：
Deleteallreaderattributedata：
C:342:DATADELETEReaderProperty*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
19.DeleteReaderParameter
Application：
Usedtodeleteallreaderparameterdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)ReaderParameters$(SP)$(Cond)
Clientuploadstheresultofexecution：
95

ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
ReaderParameters：tablename,menasreaderparametertable
$(Cond):use“*”representfordeleteallreaderparameterdata
Forexample：
Deleteallreaderparameterdata：
C:342:DATADELETEReaderParameters*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
20.DeleteAssistInput
Application：
Usedtodeleteallassistinput.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)AuxIn$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
AuxIn：tablename,meansassistinput.
$(Cond):use“*”representfordeleteallassistinputdata
Forexample：
Deleteallassistinputdata：
C:342:DATADELETEAuxIn*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
96

21.DeleteAssistOutput
Application：
Usedtodeleteallassistoutputdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)AuxOut$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
AuxOut： tablename,meanstheassistoutput
$(Cond):use“*”representfordeleteallassistoutputdata
Forexample：
Deleteallassistoutputdata：
C:342:DATADELETEAuxOut*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
22.DeleteDefaultWiegandData
Application：
UsuallyusedtodeleteadefaultWieganddataortodeletealldefaultWieganddata。
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DefaultWGFormat$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
97

DefaultWGFormat： tablename，meansdefaultWiegandtable
$(Cond):ID=xmeansdeletedefaultWieganddata,IDisx
CardBit=xmeansdeletedefaultWieganddata,CardBitisx
use“*”representfordeletealldefaultWieganddata.
Forexample：
DeleteWieganddataID=1orCardBit=26：
C:342:DATADELETEDefaultWGFormatID=1
C:343:DATADELETEDefaultWGFormatCardBit=26
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
ID=343&return=0&CMD=DATA
23.DeleteWiegandData
Application：
UsedtodeleteonecertainWieganddataordeleteallWieganddata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)WGFormat$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
WGFormat：tablename，meansWiegandtable
$(Cond):ID=xmeansdeleteWieganddata,IDisx
CardBit=xmeansdeleteWieganddata,CardBitisx
use“*”representfordeleteallWieganddata
Forexample：
DeleteWieganddataID=1orCardBit=26：
C:342:DATADELETEWGFormatID=1
C:343:DATADELETEWGFormatCardBit=26
Clientuploadstheresultofexecution：
98

ID=342&return=0&CMD=DATA
ID=343&return=0&CMD=DATA
24.DeleteReaderWiegandData
Application：
UsedtodeleteonecertainWiegandreaderordeleteallWiegandreaderdata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)WGFormat$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
WGFormat： tablename，meansreaderWiegandtable
$(Cond):ReaderID=xmeansdeletereaderWieganddata,ReaderIDisx
DevID=xmeansdeletereaderWieganddata,DevIDisx
use“*”representfordeleteallreaderWieganddata
Forexample：
DeletereaderWieganddata,ReaderID=1orDevID=24：
C:342:DATADELETEWGFormatReaderID=1
C:343:DATADELETEWGFormatDevID=24
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
ID=343&return=0&CMD=DATA
25.DeleteInputControl(limitedbytime)
Application：
Usedtodeleteallinputcontrol(limitedbytime)
Format：
Serverissuescommands:
99

C:${CmdID}:DATA$(SP)DELETE$(SP)InputIOSetting$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
InputIOSetting： tablename，meansinputcontroldatatable(limitedbytime)
$(Cond):use“*”representfordeleteallinputcontroldata(limitedbytime)
Forexample：
Deleteallinputcontroldata(limitedbytime)：
C:342:DATADELETEInputIOSetting*
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
26.Deleteverificationmethoddataofdifferenttimeperiod
Application：
Usedtodeleteonecertainverificationmethoddataofdifferenttimeperiodordeleteallofthem.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DiffTimezoneVS$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DiffTimezoneVS：tablename，meansverificationmethodtableofdifferenttimeperiod
$(Cond):TimezoneID=xmeansdeleteverificationmethoddataofdifferenttime,TimezoneIDisx
use“*”representfordeleteallverificationmethoddataofdifferenttimeperiod.
Forexample：
Deleteverificationmethoddataofdifferenttimeperiod,TimezoneID=1：
C:342:DATADELETEDiffTimezoneVSTimezoneID=1
100

verificationmethoddataofdifferenttimeperiod：
ID=342&return=0&CMD=DATA
27.Deleteverificationmethoddataofdifferenttimeperiod
Application：
Usuallyusedtodeleteverificationdataindifferenttimeperiodsofadoororverificationdataindifferenttimeperiodsofawhole
department.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)DoorVSTimezone$(SP)$(Cond)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
DoorVSTimezone： tablename，meansverificationmethodtableofdifferenttimeperiod
$(Cond):DoorID=xrepresentfordeleteverificationmethodtableofdifferenttimeperiod,DoorIDisx
use“*”representfordeleteallverificationmethodtableofdifferenttimeperiod
Forexample：
Deleteverificationmethodtableofdifferenttimeperiod,DoorID=1：
C:342:DATADELETEDoorVSTimezoneDoorID=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
28.Deleteverificationmethodtableofdifferentuser
Application：
Usuallyusedtodeleteverificationdataofdifferentperiodsofauserorverificationdataofdifferentperiodsofallusers.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)PersonalVSTimezone$(SP)$(Cond)
101

Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
PersonalVSTimezone： tablename，meansverificationmethodtableofdifferentuser
$(Cond):PIN=xmeansdeleteverificationmethodtabledataofdifferentuser,PINisx
PIN=xandDoorID=xmeansdeleteverificationmethodtabledataofdifferentuserPINisxandDoorIDisx
Use“*”representfordeleteverificationmethodtabledataofdifferentuser
verificationmethodtableofdifferentuser：
deleteverificationmethodtabledataofdifferentuser,PIN=1orPIN=1andDoorID=1：
C:342:DATADELETEPersonalVSTimezonePIN=1
C:343:DATADELETEPersonalVSTimezonePIN=1 DoorID=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
ID=343&return=0&CMD=DATA
29.DeleteSuperUserAuthorityData
Application：
Usuallyusedtodeleteasuperuserauthoritydataortodeleteallsuperuserauthoritydata.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)DELETE$(SP)SuperAuthorize$(SP)$(Cond)
Serverissuescommands：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
SuperAuthorize：tablename，meanssuperuserauthoritytable
$(Cond):Pin=xmeansdeletesuperuserauthoritytable,Pinisx
use“*”representfordeleteallsuperuserauthoritytable
Forexample：
102

Deleteuperuserauthoritytabledata,Pin=1：
C:342:DATADELETESuperAuthorizePin=1
Clientuploadstheresultofexecution：
ID=342&return=0&CMD=DATA
30.DeleteComparisonPhoto
Application：
Usedtodeleteuserphotocomparisons.
Format：
Clientuploadstheresultofexecution：
C:${CmdID}:DATA${SP}DELETE${SP}biophoto${SP}PIN=${XXX}
Clientuploadstheresultofexecution：
ID=${XXX}&return=${XXX}&CMD=DATA
Annotation：
PIN=${XXX}：userID.
31.DeleteUserPhotos
Application：
Deleteuserphotos
Commandformat：
Serverissuescommands：
C:${CmdID}:DATA${SP}DELETE${SP}userpic${SP}pin=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
pin=${XXX}：userID.
103

12.1.3 COUNT Sub Command
Application：
Numberofdataspecifiedinaspecifiedtableinastatisticaldeviceornumberofdatasatisfiedinaspecifiedtable
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)COUNT$(SP)$(TableName)$(SP)$(Cond)
Clientuploadstheresultofexecution：
POST
/iclock/querydata?SN=$(SerialNumber)&type=count&cmdid=${CmdID}&tablename=user&count=${XXX}&packcnt=${XXX}&pac
kidx=${XXX}HTTP/1.1
……
$(TableName)=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
$(Cond):filterconditionlist,conditionalfieldname1=value1\tconditionalfieldname2=value 2\tconditionalfieldname3=
value3。Whenfilterconditiontableis*,meanscalculatethewholetable;Whentherearemorethanonelistoffilterconditions,
therelationshipbetweenmultipleconditionsis"and".
/iclock/querydata:TheURIusedbytheclienttouploadeligibledata
type=count:Clientuploaddatatypeisstatistics
count:Numberofreturneddata.
packcnt： Totalnumberofpackages.Whenthereismoredata,itneedstobedividedintomultiplepackages.Thisvalueisused
toindicatehowmanypackagesaresentintotal.
packidx： IDofthepackages，representsthenumberofpackagesinallpackagesthatarecurrentlybeingsent.。
$(TableName)=${XXX}：Ontheleftoftheequalsignisthetablename,thevalueontherightisthenumberofeligibledatainthe
table。
COUNTSubcommandscontainthreeinteractiveprocesses： Clientaccesscommand->Theserverreturnsthecountcommand
->Clientreturnsstatistics->Theserverreturnsok->Clientreturnscommandexecutionresults->Serverreturnsok.nomore
descriptionbelow,exceptfortheimportantparts.
1.ObtaintheNumberofUsers
Application：
104

Usedtoobtainthenumberofdeviceusers.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)COUNT$(SP)user$(SP)$(Cond)
Clientuploadsthestaticsresult：
user=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
user： tablename，Referstothenumberofuserinformationtablesobtained
$(Cond)： normallynoconditionsaresettoindicatethenumberofuserstoberetrieved
Forexample：
Serverissuescommands：
C:288:DATACOUNTuser
Serverissuescommands：
POST/iclock/querydata?SN=3383154200002&type=count&cmdid=288&tablename=user&count=1&packcnt=1&packidx=1
HTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
Content-Length:6
……
user=5
Clientuploadstheresultofexecution：
ID=288&return=0&CMD=DATA
2.Getthenumberofaccesscontrolrecords
Application：
Usedtoobtainthenumberofclientaccesscontrolrecords
Annotation：
105

Theinteractionprocessandformataresimilartothenumberofuserstobecaptured,justreplacethetablenamewith
"transaction"
3.Obtainnumberoffingerprinttemplate
Application：
Obtainnumberoffingerprinttemplatefromclient
Annotation：
Theinteractionprocessandformataresimilartothenumberofusersacquired,justreplacethetablenamewith"template10"
4.Obtainnumberofcomparisonphoto
Application：
Obtainnumberofcomparisonphotofromdevice.
Annotation：
Biophoto:tablename,meanstheobtainnumberofcomparisonphoto
$(Cond):normallynoconditionset,meansobtainnumberofallcomparisonphoto
Forexample：
Serverissuescommands：
C:80:DATACOUNTbiophoto
Serveruploadsthecountresult:
POST
/iclock/querydata?SN=1809140005&type=count&cmdid=80&tablename=biophoto&count=1&packcnt=1&packidx=1
HTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
Content-Length:10
……
biophoto=2
Clientuploadstheresultofexecution：
ID=80&Return=0&CMD=DATACOUNT
12.1.4 QUERY Sub Command
106

Theservermainlyrequeststouploaddatathatmeetsthequeryrequirements.
Format：
Serverissuescommands：
C:${CmdID}:DATA$(SP)QUERY$(SP)tablename=$(XXX),fielddesc=$(XXX),filter=$(XXX)
Clientuploadseligibledata：
POST
/iclock/querydata?SN=$(SerialNumber)&type=tabledata&cmdid=$(XXX)&tablename=$(TableName)&count=$(XXX)&packcnt=$
(XXX)&packidx=$(XXX)HTTP/1.1
……
$(DataRecord)
Serverresponse：
$(TableName)=$(XXX)
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=DATA
Annotation：
Tablename:representsthenameofthetabletobequeried
Fielddesc:representsafield,whenthisfieldis*itrepresentsallfieldsinthequerytable,otherwiseitqueriesthespecifiedfields.
Filter:representsaquerycondition.Whenthisfieldis*itmeansnotfiltered.WhenthisfieldisNewRecordandtablenameis
transaction,itmeansqueryinganewrecord.
Somedevicessupportqueryingrecordsforaspecifiedperiodoftimewhenthisfieldisstarttime=\tendtime=.
/iclock/querydata:TheURIusedbytheclienttouploadeligibledata
type:datatype，tabledataintheQUERYcommand,representedasdataintables
count:Numberofreturneddata.
packcnt： Totalnumberofpackages.Whenthereismoredata,itneedstobedividedintomultiplepackages.Thisvalueisused
toindicatehowmanypackagesaresentintotal.
packidx： IDofthepackages,representsthenumberofpackagesinallpackagesthatarecurrentlybeingsent.
$(DataRecord)： Requiredtouploadeligibledata,thespecificformataccordingtothetablename.
return： returnvalueisthenumberofusersuploadedthistime
1.Querytheusers
Application：
Serveractivelyrequestsuserstoupload,whichisoftenusedtoobtainallusersofthedevice.
Format：
107

Serverissuescommands;
C:415:DATA$(SP)QUERY$(SP)tablename=user,fielddesc=$(XXX),filter=$(XXX)
Clientuploadthedata：
POST
/iclock/querydata?SN=$(SerialNumber)&type=tabledata&cmdid={CmdID}&tablename=user&count=$(XXX)&packcnt=$(XXX)&p
ackidx=$(XXX)HTTP/1.1
……
$(DataRecord)
Serverresponse：
user=$(XXX)
Clientuploadstheresultofexecution
ID=${CmdID}&return=$(XXX)&CMD=DATA
Annotation：
tablename： ifthetablenameisuser,itrepresentfortheusertable,andthendealwithuserdata.
$(DataRecord)： ifthetablenameisuser,thedataformatisuserdataformat,thedescriptionofuserdataformatinthe
[uploadinguserinformation].
Forexample：
Serverissuescommands:
C:415:DATAQUERYtablename=user,fielddesc=*,filter=*
Theclientuploadingthedataof3users:
POST
/iclock/querydata?SN=3383154200002&type=tabledata&cmdid=415&tablename=user&count=3&packcnt=1&packidx=1
HTTP/1.1
……
useruid=1 cardno=pin=1 password= group=1starttime=0endtime=0 name= privilege=0disable=0
verify=0
useruid=2 cardno=pin=2 password=1 group=1starttime=0endtime=0 name= privilege=0disable=0
verify=0
useruid=3 cardno=pin=3 password= group=1starttime=0endtime=0 name= privilege=0disable=0
verify=0
Serverresponseithasbeenrecived3users:
user=3
Clientuploadsresultsofsuccessfulexecution
ID=415&return=3&CMD=DATA
2. Querythefingerprinttemplate
Application：
108

Theserverrequeststheclienttouploadtherequiredfingerprinttemplateautomaticly,whichisoftenusedtoacquireallthe
usersandthentoacquireallthefingerprinttemplates.
Annotation：
Similarwiththequeryuser,thetablenameisreplacedbytemplateev10,$(DataRecord)formatisfingerprinttemplateformat,
whichhasbeendescribedin[UploadFingerprintTemplate].
3.Querytheaccesscontrolrecords
Application：
Theserveractivelyrequeststheclienttouploadtherequiredaccesscontrolrecords,whichareoftenusedtoobtainallaccess
controlrecordsoraccessrecordswithinaspecifiedintervalaftertheaccountcommandfailstoreconcile.
Format：
Serverissuescommands;
C:415:DATA$(SP)QUERY$(SP)tablename=transaction,fielddesc=$(XXX),filter=$(XXX)
Clientuploadsdata：
POST
/iclock/querydata?SN=$(SerialNumber)&type=tabledata&cmdid={CmdID}&tablename=transaction&count=$(XXX)&packcnt=$(
XXX)&packidx=$(XXX)HTTP/1.1
……
$(DataRecord)
Serverresponse：
transaction=$(XXX)
Clientuploadsresultsofsuccessfulexecution
ID=${CmdID}&return=$(XXX)&CMD=DATA
Annotation:
Commandformatissimilarwithuserquery,tablenameisreplacedtotransaction
$(DataRecord)： formatistheaccesscontrolformat,detailsasfollowing:
transaction$(SP)cardno=$(XXX)$(HT)pin=$(XXX)$(HT)verified=$(XXX)$(HT)doorid=$(XXX)$(HT)eventtype=$(XXX)$(HT)inoutst
ate=$(XXX)$(HT)time_second=$(XXX)$(HT)index=$(XXX)$(HT)sitecode=$(XXX)$(HT)devid=$(XXX)$(HT)
transaction:tablename,meansdatatypeisaccesscontrolrecords
cardno:cardnumber
pin:employeenumber
verified:verificationmethodcode,pleasereferto[appendix3]and[verificationmethodcodedescription]togetthedetails
doorid： doorID
109

eventtype： eventtype
inoutstate： inandoutstatus,0meansin,1meansout
time_second： recordtimestamp,forexample,time_second=583512660,time_secondiscalculatedby[appendix5]algorithm,
andusethe[appendix6]methodtogettheyear,month,day,hour,minuteandsecond.
index：IDofaccesscontrolrecords
sitecode：sitecode
devid： devicecode
${LF}isusedtoconnectmultiplerecords
Specialdescription:
Whentheconditionoffiltertis“NewRecord”,itmeanstoquerythenewrecordthatneverhasbeenuploaded.
Forexample：
Serverissuescommands：
C:415:DATAQUERYtablename=user,fielddesc=*,filter=*
Clientuploadaccesscontrolrecords:
POST
/iclock/querydata?SN=3383154200002&type=tabledata&cmdid=415&tablename=transaction&count=1&packcnt=1&packidx=1
HTTP/1.1
……
transactioncardno=0 pin=0 verified=200 doorid=1 eventtype=100 inoutstate=2
time_second=548003688 index=92 sitecode=0 devid=1sn=3383154200002
Serverresponse：
transaction=1
Clientuploadsresultsofsuccessfulexecution：
ID=415&return=1&CMD=DATA
4.QuerytheWIFIlist
Application：
ThesoftwaresendsthecommandtoquerytheWiFilist.Afterthedevicequeriesthenearbywifi,ituploadsthecorresponding
ssidandotherinformationtothesoftware.
Format：
Serverissuescommands;
C:415:DATA$(SP)QUERY$(SP)tablename=[APList],fielddesc=$(XXX),filter=$(XXX)
Clientuploaddata:
110

POST
/iclock/querydata?SN=$(SerialNumber)&type=vmtable&cmdid={CmdID}&tablename=APList&count=$(XXX)&packcnt=$(XXX)&
packidx=$(XXX)HTTP/1.1
……
$(DataRecord)
Serverresponse：
APList=$(XXX)
Clientuploadsresultsofsuccessfulexecution
ID=${CmdID}&return=$(XXX)&CMD=DATA
Annotation：
tablename： [APList],virtualtableofWifi
$(DataRecord)： Wifidataformatasfollowing
APList$(SP)ecn=$(XXX)$(HT)ssid=$(XXX)$(HT)rssi=$(XXX)$(HT)mac=$(XXX)
APList：virtualtableofWifi
ecn：congestionindicatordirectly
ssid： usernameofWIFI
rssi：signal
mac：MACaddress
Forexample：
Serverissuescommand:
C:415:DATAQUERYtablename=[APList],fielddesc=*,filter=*
Clientuploadsdata:
Uploadrequestprotocol：
POST
/iclock/querydata?SN=$(SerialNumber)&type=vmtable&cmdid=415&tablename=APList&count=%d&packcnt=%d&packidx=%d
HTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
APListecn=%?\tssid=%?\trssi=%?\tmac=%?
APListecn=%?\tssid=%?\trssi=%?\tmac=%?
111

APListecn=%?\tssid=%?\trssi=%?\tmac=%?
Serverresponse：
APList=3
Clientuploadsresultsofsuccessfulexecution
ID=415&return=3&CMD=DATA
5.QuerytheComparisonPhoto
Application：
Theserveractivelyrequeststouploadtherequiredcomparisonphotos,whichisoftenusedtoobtainallthecomparisonphotos
ofthedevice.
Format：
Serverissuecommands:
C:99:DATA$(SP)QUERY$(SP)tablename=biophoto,fielddesc=$(XXX),filter=$(XXX)
Clientuploadsdata:
POST
/iclock/querydata?SN=$(SerialNumber)&type=tabledata&cmdid={CmdID}&tablename=biophoto&count=$(XXX)&packcnt
=$(XXX)&packidx=$(XXX)HTTP/1.1
……
$(DataRecord)
Serverresponse:
biophoto=$(XXX)
Clientuploadsresultsofsuccessfulexecution
ID=${CmdID}&return=$(XXX)&CMD=DATAQUERY
Annotation：
Tablename:whentablenameisbiophotoonlycomparephototable.
$(DataRecord):whentablenameisbiophoto,andthedataformatisphotocomparison，thedataformatofphotocomparison
hasbeenexplainedinthe[uploadingphotocomparison].
Forexample：
Serverissuecommands:
C:99:DATAQUERYtablename=biophoto,fielddesc=*,filter=*
Clientupload2dataofphotocomparison:
POST
/iclock/querydata?SN=1809140005&type=tabledata&cmdid=99&tablename=biophoto&count=1&packcnt=2&packidx=1
112

HTTP/1.1
……
biophotopin=123filename=123.jpgtype=9size=95040content=AAAA.......
Serverresponse,onecomparisonphotohasbeenreceived:
biophoto=1
POST
/iclock/querydata?SN=1809140005&type=tabledata&cmdid=99&tablename=biophoto&count=1&packcnt=2&packidx=2
HTTP/1.1
……
biophotopin=124filename=124.jpgtype=9size=95040content=AAAA.......
Serverresponse,onecomparisonphotohasbeenreceived:
biophoto=1
Afterallthecomparisonphotosbeinguploadedsuccessfully,theclientreturntheresults.
ID=99&Return=2&CMD=DATAQUERY
113

12.2 ACCOUNT
Itisonlyusedtouploadaccesscontrolrecordsforserversoftwarereconciliation.[reconciliation]referstothesoftwareaccording
totheirownaccesscontrolrecordsandequipmentuploadedaccesscontrolrecordstodeterminewhetherthereisalackofsome
accesscontrolrecords.
12.2.1 Integrated machine
Format：
Serverissuescommands：
C:${CmdID}:ACCOUNT$(SP)transaction$(SP)ContentType=tgz$(SP)MaxIndex=0
Clientuploadthedatathatmeettherequirements：
POST
/iclock/querydata?SN=$(SerialNumber)&type=tabledata&cmdid=${CmdID}&tablename=transaction&count=${XXX}&datafmt=3
&Stamp=9999
……
name=transaction.tgz
size=${XXX}
datacode=base64
datatype=tgz$(NULL)$(DataRecord)
Serverresponse：
transaction=${XXX}
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=ACCOUNT&transaction&StartTime=${XXX}&EndTime=${XXX}&RecordSum=${XXX}
Annotation：
transaction： tablename,meanstheaccesscontrolrecords
ContentType:textformat,tgzmeanstheformatofcompressedpacakage
MaxIndex：needtouploadaccesscontrolrecordID,whichisbiggerthanthisvalue.Ifthevalueis0,itmeanstouploadallaccess
controlrecords.
/iclock/querydata:theURIthatbeingusedwhenclientuploadingqualifieddata.
type:Thetypeofdatauploaded,tabledataintheaccountcommandisrepresentedasdatainthetable
tablename：tablename,accountcommandonlyforaccesscontrolrecordcurrently,soallthetablenamesintheaccount
commandaretransaction.
114

Count:numberofuploadeddata
datafmt：Theformatofuploadeddata,whichisfixedto3atthisstageunderthiscommand.Itisexpressedascompressed
packageformat.
Stamp： timestamp,itisfixedto9999underthiscommandofcurrentstage.
name：nameofcompressedpackage,transaction.tgzrepresentforcompressedpackageofaccesscontrolrecords.
Size:sizeofcompressedpackage
datacode： thedatatypethatusedwhenuploadingcompressedpackages,base64representforbase64foramt,the
compressedpackageneedtoconvertedtobase64formatfirst.
datatype： datatype,tgzrepresentfortheformatofcompressedpackage.
$(DataRecord):datacombinatedbymultipleaccesscontrolrecords(formatreferto[uploadingaccesscontrolrecord])are
packageintocompressedpackagesandthenconvertedtobase64data.
transaction=${XXX}： ${XXX}isthenumberofaccesscontrolrecordsuploadedfortheclient
return： uploadednumberofqualifiedaccesscontrolrecords
CMD:itisfixedtobeACCOUNTintheaccountcommand
StartTime:starttimeofaccesscontrolrecord,reservefornow,uploademptydata
EndTime： endtimeofaccesscontrolrecord,reservefornow,uploademptydata
RecordSum:uploadednumberofqualifiedaccesscontrolrecords
Forexample：
Allaccesscontrolrecordsneedtobeuploadedincompressedpackageformat：
Serverissuescommands：
C:291:ACCOUNTtransactionContentType=tgzMaxIndex=0
Clientuploadsdataconsistingof41accesscontrolrecords：
POST
/iclock/querydata?SN=$(SerialNumber)&type=tabledata&cmdid=291&tablename=transaction&count=41&datafmt=3&Stamp=9
999
……
name=transaction.tgz
size=636
datacode=base64
datatype=tgz\0【base64dataflow】
115

Serverresponse：
transaction=41
Clientuploadsresultsofsuccessfulexecution：
ID=291&Return=41&CMD=ACCOUNT&transaction&StartTime=&EndTime=&RecordSum=41
12.2.2 Controller
Format：
Therearethreekindsofcommandsissuedbyservers：
1)C:${CmdID}:ACCOUNT$(SP)transaction$(SP)MaxIndex=${XXX}
2)C:${CmdID}:ACCOUNT$(SP)transaction$(SP)StartIndex=${XXX}$(HT)EndIndex=${XXX}
3)C:${CmdID}:ACCOUNT$(SP)transaction$(SP)StartTime=${XXX}$(HT)EndTime=${XXX}
Qualifieddatauploadedbytheclient：
First,deviceuploadthesummaryinformation：
URL:
POST/iclock/cdata?SN=$(SerialNumber)&cmdid=${CmdID}&desc=overviewHTTP/1.1
Content:
SumCount=${XXX}
FileName=${XXX}
ContentType=${XXX}
FileCount=${XXX}
Serverreturn：
OK
thenthedeviceuploadtheaccesscontrolrecordsinfile：
URL:
POST
/iclock/file?SN=$(SerialNumber)&cmdid=${CmdID}&fileseq=${XXX}&contenttype=tgz&table=transaction&count=$(XXX)
HTTP/1.1
Content:
transaction.tgzContent。
transaction.tgzGenerationprocess：
116

a.firstconverttheaccesscontrolrecordofcountnumberintoaccesscontrolpush,andthenstorethem
intransaction.txt,forexample
cardno=0 pin=0 verified=200 doorid=1 eventtype=100 inoutstate=2
time_second=548003687 index=92
cardno=0 pin=0 verified=200 doorid=1 eventtype=100 inoutstate=2
time_second=548003688 index=93
cardno=0 pin=0 verified=200 doorid=1 eventtype=100 inoutstate=2
time_second=548003689 index=94
b.converttransaction.txtintotransaction.tgz
serverreturn：
OK
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=ACCOUNT
Annotation：
transaction： tablename,meansaccesscontrolrecords
MaxIndex： needtouploadaccesscontrolrecordbiggerthanthisvalue,whenitis0meansuploadallaccesscontrolrecords.
StartIndex：AccesscontrolrecordIDthatneedstobeuploadedisgreaterthanorequaltothisvalue.
EndIndex：AccesscontrolrecordIDthatneedstobeuploadedissmallerthanorequaltothisvalue.
StartTime：Accesscontrolrecordtimethatneedstobeuploadedisgreaterthanorequaltothisvalue.Timeformatis
XXXX-XX-XXXX:XX:XX,forexample,2018-02-2216:19:20
EndTime：Accesscontrolrecordtimethatneedstobeuploadedissmallerthanorequaltothisvalue.Timeformatis
XXXX-XX-XXXX:XX:XX,forexample,2018-02-2216:19:20
SumCount：numberofaccesscontrolrecords
FileName：filename
ContentType：formatofthecontent,tgzrepresentfortheformatofcompressedpackage
FileCount：Numberofqualifiedaccesscontrolrecordssubcontracted
fileseq：Uploadfilesubpackageindex,startingfrom1
117

12.3 Test Host command
Application：
Thesoftwaresendsthetestnetworkcommand,thedevicereceivesthecommand,carriesontheconnectiontestaccordingto
theIPaddressandtheportprovided,andfinallyrepliestheresult.
Format：
Serverissuecommands：
C:295:TestHostAddress=110.80.38.74:8092
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=Test(SP)Host
Annotation:
Address:IPandportoftestingserver.
12.4 CONTROL DEVICE Control Command
Application：
Controlequipmentrestart,remoteopendoor,remoteclosedoor,cancelalarm,opennormally,disablenormallyopen,control
auxiliaryoutput.
Format：
Serverissuescommands：
C:$(CmdID):CONTROL$(SP)DEVICE$(SP)AABBCCDDEE
Clientuploadstheresultofexecution：
ID=${CmdID}&return=${XXX}&CMD=CONTROL$(SP)DEVICE
Annotation:
AA 、BB、CC、DDarefoursetsofdoublebytestrings,everysetisconvertedfromanintegerofonebyteby%02X,respectively.
Amongthem,AarepresentforAAcontrolcommandtype,detailasfollowing
|AA|BB|CC|DD|EE|
|------|
118

|01controloutput|00openalldoor，01-10doorID|01controllock，02controlauxiliaryoutput|00close，FF
open，01-FFopeningtime|operator|
|02cancelalarm|00cancelallalarms，01-10doorID|||operator|
|03restartthedevice|00restartcurrentdevice，01-10slavedeviceID|||operator|
|04open|00alldoors，01-10doorID|00forbide，01open||operator|
|05issueadministrationtodoor|00alldoors，01-10doorID|||operator|
|06lock/unlockdoor|00openalldoors，01-10doorID|00unlock,01lock||operator|
|07controldoubleopen,doublecloseunderemergencysituation|01emergencydoubleopen,02emergency
doubleclose|||operator|
|08zigbeecommand|01renetworking，02stoprenetworking，03allowtoaccessnetwork，04stopaccessing
network|||operator|
|09Wiegandtestcommand|01startWiegandtest，02endWiegandtest|||Operator|
|10485lightingcommand||||operator|
|11switchnetworkcommand|01wirednetworkswitchto4G，02wirednetworkswitchtoWIFI，034Gswitch
towirednetwork,04WIFIswitchtowirednetwork|||operator|
|12IDregistrationcommand|01startIDregistrationmode,00endIDregistrationmode|00meansopenall
doors,01-10doorID|overtime|operator|
|13querytheconnectstatuscommandofthedevice||||operator|
Forexample：
1)Serversendscommandtoopendoor1for5seconds
C:221:CONTROLDEVICE01010105
2）Serversendscommandtocancelalarmofdoor1：
C:222:CONTROLDEVICE02010000
3）Serversendscommandtorestartthedevicenow：
C:223:CONTROLDEVICE03000000
4）ServersendscommandtotestWiegand：
C:224:CONTROLDEVICE0900000000
Afterreceivethecommandmuploadrequestprotocol：
POST/iclock/cdata?SN=$(SerialNumber)&table=testdataHTTP/1.1
Cookie:token=${XXX}
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
119

……
type=wg\tbitscount=%?\tbits=%?\tsn=%?
Serverreply：
OK
5）Serversendscommandtoqueryconnectionstatusofsubdevice：
C:225:CONTROLDEVICE0D000000
6）Switchnetworkcommand：
Wirednetworkswitchto4G：C:226:CONTROLDEVICE0B010000
WeiednetworkswitchtoWIFI：
C:227:SETOPTIONSTempWirelessSSID=11,TempWirelessKey=11(TempWirelessSSID：WIFISSID，WIFIkey)
C:228:CONTROLDEVICE0B020000
4Gswitchtowirednetwork：C:229:CONTROLDEVICE0B030000
WIFIswitchtowirednetwork：C:230:CONTROLDEVICE0B040000
7）Clientuploadsresultsofsuccessfulexecution：
ID=224&return=0&CMD=CONTROLDEVICE
12.4.1 UPGRADE
Remotefirmwareupdate
Application：
Firmwareforremotelyupgradingclientdevicesfromserversoftware
Remotefirmwareupdatemethod1:
Application：
Updateclientfirmwareremotely,compatiblecontrollerandnewarchitectureintegratedmachine.Updatefilesneedtobe
formattedbyserverandsenttoclient.
Format：
Serverissuescommands：
C:${CmdID}:UPGRADE$(SP)checksum=${XXX},url=$(URL),size=${XXX}
120

ClientdownloadsupdatepackagesfromURLsincommands：
GET/iclock/file?SN=$(SerialNumber)&url=$(URL)HTTP/1.1
……
Clientuploadstheresultofexecution：
ID=${CmdID}&Return=${XXX}&CMD=UPGRADE
Annotation：
Checksum：checkvalueofmd5
url：downloadaddressofupdatefile,nameofitisemfw.cfg
sizesizeoforiginalfile
Specialdescription：
Inthismethod,firmwareupgradefilesareconvertedfromserverstoBase64formatdatawhentheyaredownloaded.When
theclientreceivesthefile,itneedstobeconvertedintobinaryformatandnamedemfw.cfg
Forexample：
serverissuethecommandofupdatefirmware：
C:384:UPGRADE
checksum=a5bf4dcd6020f408589224274aab132d,url=http*//localhost*8088\fireware\F20\admin\emfw.cfg,size=2312
clientrequesttodownloadupdatepackage：
GET/iclock/file?SN=3383154200002&url=http://192.168.213.17:8088/fireware/F20/admin/emfw.cfgHTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
……
Clientuploadsresultsofsuccessfulexecution：
ID=384&Return=0&CMD=UPGRADE
Firmwareupdateremotelymethod2:
Application：
Upgradeclientfirmwareremotelyandgetfilesdirectlywithoutchangingformat.Clientcangetfilesdirectly.
Format：
121

Serverissuescommands：
C:${CmdID}:UPGRADE$(SP)type=1,checksum=${XXX},size=${XXX},url=$(URL)
Clientrequesttodownloadupdatepackage：
GET/iclock/file?SN=$(SerialNumber)&url=$(URL)HTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
……
Clientuploadstheresultofexecution：
ID=${CmdID}&Return=${XXX}&CMD=UPGRADE
Annotation：
Type: 1representsobtainupdatefilesfromurl,only1issupportedfornow.
Checksum：representsforthecheckvalueofmd5
url：downloadaddressofupdatefileresource,updatefilenameisemfw.cfg
sizesizeofupdatepackage
Specialdescription：
Inthismethod,thefirmwareupdatefileisdirectlyacquiredbytheclient,andthereisnoneedtochangetheformat.
Forexample：
Serverissuescommands：
C:123:UPGRADEtype=1,checksum=oqoier9883kjankdefi894eu,size=6558,url=http://192.168.0.13:89/data/emfw.cfg
Clientrequesttodownloadupdatepackage：
GET/iclock/file?SN=3383154200002&url=http://192.168.0.13:89/data/emfw.cfgHTTP/1.1
Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.0.13:89
……
Clientuploadsresultsofsuccessfulexecution：
ID=384&Return=0&CMD=UPGRADE
122

12.5 Configuration
Configuretheclientorobtaintheconfigurationinformationoftheclient。
12.5.1 SET OPTIONS
Application：
Settheconfigurationparameterofclient,likeip,gateway,drivingtimeoflock,andsoon.
Format：
Serverissuescommands：
C:$(CmdID):SET$(SP)OPTIONS$(SP)parameter-valuelist
Clientuploadstheresultofexecution：
ID=$(CmdID)&Return=0&CMD=SETOPTIONS
Annotation：
Theparameterlistisintheformofparametername=parametervalue,separatedbycommasiftherearemorethanone
parameter,andthelastoneiscomma-free.
Forexample:
Modifyip,netgateandcovercode
C:403:SETOPTIONSIPAddress=192.168.213.221,GATEIPAddress=192.168.213.1,NetMask=255.255.255.0
SettingServerIPandPortinClient
C:399:SETOPTIONSWebServerIP=192.168.213.221,WebServerPort=8088
Synchronizationtimetoclient：
C:401:SETOPTIONSDateTime=583080894
Annotation：
DateTime： Valueisthecurrenttimeoftheserverandusingthe[appendix5]toconvertthenumberofseconds
Whensomedevicesreceivethiscommand,thesynchronizationtimeends.Whensomedevicesexecutethiscommand,the
followingrequestswillbetriggeredimmediately.Compatibilityprocessingisneeded.
Request：
GET/iclock/rtdata?SN=3383154200002&type=timeHTTP/1.1
123

Cookie:token=af65a75608cf5b80fbb3b48f0b4df95a
Host:192.168.213.17:8088
……
Reply：
HTTP/1.1200OK
Server:Apache-Coyote/1.1
Content-Type:text/plain;charset=UTF-8
Content-Length:33
Date:Wed,11Jan201701:30:03GMT
DateTime=583050990,ServerTZ=+0800
Annotation：
DateTime:valueisGreenwichTimeandusingthenumberofsecondsconvertedby[Appendix5]
ServerTZ： timezoneoftheserver
modifythecommunicationpassword
C:402:SETOPTIONSComPwd=1
settherelatedparameterofaccesscontrol
C:405:SETOPTIONS
Door1Drivertime=5,Door1KeepOpenTimeZone=0,Door1ValidTZ=1,Door1SupperPassWord=,Door1Intertime=0,Door1VerifyTyp
e=0,Door1SensorType=1,Door1Detectortime=15,Door1CloseAndLock=0,Door1ForcePassWord=,Reader1IOState=0,WiegandIDI
n=1,WiegandID=1
Door1Drivertime：lockdrivingtimeofdoor1
Door1KeepOpenTimeZone： opentimeperiodofdoor1
Door1ValidTZ： effectivetimeperiodofdoor1active
Door1SupperPassWord： superpassword
Door1Intertime： creditcardinterval(nousinginnewarchitecturedevice)
Door1VerifyType： verificationmethodofdoor1
Door1SensorType： doormagnetismtypeofdoor1,0meansno,1meansopen,2meansclose
Door1Detectortime： delaytimeofdoor1magnetism
Door1CloseAndLock： ifthedoorcloseandlockfunctionissupported
Door1ForcePassWord： Coercioncode
124

Reader1IOState： inandoutstatusofreader1
WiegandIDIn：
WiegandID：
Clientuploadsresultsofsuccessfulexecution：
ID=405&Return=0&CMD=SETOPTIONS
12.5.2 GET OPTIONS
Application：
Configurationinformationofobtaineddevice.
Format：
Serverissuescommands：
C:$(CmdID):GET$(SP)OPTIONS$(SP)listofparametername
Clientuploadsparametersthatneedtobeobtained：
POST
/iclock/querydata?SN=$(SerialNumber)&type=options&cmdid=$(CmdID)&tablename=options&count=1&packcnt=1&packidx=1
HTTP/1.1
……
parameter-valuelist
Clientuploadsresultsofsuccessfulexecution：
ID=$(CmdID)&Return=0&CMD=GETOPTIONS
Annotation:
/iclock/querydata:URIusedbyclienttouploadqualifieddata.
type:whenitisoptions,itmeansclientuploaddatatypeisparameter
tablename：tablename,whenitisoptions,meansitisparameterconfigurationtable.
count:numberofreturneddata.
packcnt： totalnumberofpackages.Whenthereismoredata,itneedstobedividedintomultiplepackages.Thisvalueisused
toindicatehowmanypackagesaresentintotal.
packidx：IDofthepackage,representsthenumberofpackagesinallpackagesthatarecurrentlybeingsent.。
125

Iftherearemorethanoneparameter,itisseparatedbycommas,andthelastparameterisnotcommas.
Forexample：
C:408:GETOPTIONS
~SerialNumber,FirmVer,~DeviceName,LockCount,ReaderCount,AuxInCount,AuxOutCount,MachineType,~IsOnlyRFMachine,~
MaxUserCount,~MaxAttLogCount,~MaxFingerCount,~MaxUserFingerCount,MThreshold,NetMask,GATEIPAddress,~ZKFPVersi
on,SimpleEventType,VerifyStyles,EventTypes,ComPwd
~SerialNumber： serialnumber
FirmVer： firmwareversion
DeviceName： devicename
LockCount:numberofdoors
ReaderCount： numberofreaders
AuxInCount： numberofauxiliaryinput
AuxOutCount：numberofauxiliaryoutput
MachineType：machinetypeintegratedmachine101
~IsOnlyRFMachine： WhetheronlyRFcardswitchingparametersaresupported
~MaxUserCount： Usermaximumcapacityinformation(cardmaximumcapacityinformation)
~MaxAttLogCount： attendancemaximumcapacityinformation
~MaxUserFingerCount： maximumcapacityofsingleuser
MThreshold： fingerprint1：Nmatchingthreshold
IPAddress： IPAddressofCableNetwork
NetMask： SubnetmaskforCablenetworks
GATEIPAddress： gatewayofcablenetwork
~ZKFPVersion： fingerprintalgorithmversion
SimpleEventType： Eventmerging
VerifyStyles： Thereare32supportedauthenticationmodes.Eachofthefirst16bitscorrespondstodifferentcombinationsof
authenticationmodes.RefertoAppendix3[Descriptionofauthenticationmodecodes],thecorrespondingbitsare1forsupport,
0forsupport,and200foraccesscontrolevents.
126

EventTypes：Thesupportedeventtypesare32bytes(0-31),8bitsperbyte(representedby2hexadecimaldigits)and256bits
(0-255).ThecorrespondingfunctionofeachbitreferstoAppendix2[Real-timeEventDescription],andthecorrespondingbitis
1forsupportand0forsupport.
Forexample,BF0FE03D30000100000000007000000000000000000000000077002001000000.Amongthem,the0thbyteis
BF,inthebinaryis1111101(thelowestbitisinthefront),the6thbitis0,andtheotherbitis1.Thisshowsthatonlythelinkage
eventsrepresentedbythe6thbitarenotsupportedinthefunctionofthefirsteightbitscontrol,andallothereventsare
supported
ComPwd： communicationpassword
C:409:GETOPTIONS
IclockSvrFun,OverallAntiFunOn,~REXInputFunOn,~CardFormatFunOn,~SupAuthrizeFunOn,~ReaderCFGFunOn,~ReaderLinkag
eFunOn,~RelayStateFunOn,~Ext485ReaderFunOn,~TimeAPBFunOn,~CtlAllRelayFunOn,~LossCardFunOn,DisableUserFunOn,
DeleteAndFunOn,LogIDFunOn,DateFmtFunOn,DelAllLossCardFunOn,DelayOpenDoorFunOn,UserOpenDoorDelayFunOn,Mult
iCardInterTimeFunOn,DSTFunOn,OutRelaySetFunOn,MachineTZFunOn,AutoServerFunOn,PC485AsInbio485,MasterInbio485,
RS232BaudRate,AutoServerMode,IPCLinkFunOn,IPCLinkServerIP
IclockSvrFun: ADMSswitch,1meansopen,0meansclose
OverallAntiFunOn:Regionalanti-submarinefunctionswitchparameters,unused
~REXInputFunOn:Outbuttonlockfunctionswitchparameters
~CardFormatFunOn:ifthecustomcardissupportintheWiegandreader
~SupAuthrizeFunOn:Superuserfunctionswitchingparameters
~ReaderCFGFunOn:Readerconfigurationfunctionswitchparameters,unused
~ReaderLinkageFunOn:Readerlinkagefunctionswitchparameters
~RelayStateFunOn:Switchparametersofsupportingrelaystatusfunction
~Ext485ReaderFunOn:485externalreaderfunctionswitchparameter
~TimeAPBFunOn： switchparameterofantisubmarinewarfaretime
~CtlAllRelayFunOn： Turnonallrelayfunctionswitchparameters
~LossCardFunOn:Deleteallblacklistfunctions
DisableUserFunOn： Blacklistfunctionswitchparameters
DeleteAndFunOn： Anddeletionfunctionswitchparameters
LogIDFunOn:RecordingIDfunctionswitchparameters
DateFmtFunOn:Dateformatfunctionswitchparameters
DelAllLossCardFunOn:Deleteallblacklistfunctionswitchparameters
DelayOpenDoorFunOn:Delayedopenfunction,notsupported
UserOpenDoorDelayFunOn:delayopeningtimeforauserisnotsupported
MultiCardInterTimeFunOn:Multi-cardswipeintervalswitchisnotsupported
127

DSTFunOn:Daylightsavingtimefunctionswitchparameters,notsupported
OutRelaySetFunOn:Outputconfigurationfunctionswitchparameters,notsupported
MachineTZFunOn:Machinetimezonefunctionswitchparameterscanbeset,notsupported
AutoServerFunOn:Backgroundverificationofswitchfunctionswitchparameters
PC485AsInbio485:485reader/Communicationswitching
MasterInbio485:485reader/Communicationswitching
RS232BaudRate:RS232/485baudrate
AutoServerMode:Backgroundverificationmode
IPCLinkFunOn:SoftlinkagefunctionswitchingparametersforIPCcamera,notsupported
IPCLinkServerIP:IPCcamera,notsupported
C:410:GETOPTIONSFingerFunOn,FvFunOn,FaceFunOn,~MaxFace7Count,~MaxFvCount
FingerFunOn:Fingerprintfunctionswitchparameters
FvFunOn:Fingerveinfunctionswitchparameter
FaceFunOn:facefunctionparameter
MaxFace7Count:Maximumnumberoffacialtemplates
MaxFvCount:Maximumnumberoffingervein
128

13. Background Verification
Thedevicesendsverificationsuccessdatatotheserver.Afterverification,theserverreturnstheresults,
verificationsuccessdataandcontrolcommandsasfollows.
Clientrequest
POST/iclock/cdata?SN=${SerialNumber}&AuthType=deviceHTTP/1.1
Host:${ServerIP}:${ServerPort}
Content-Length:${XXX}
……
time=${XXX}${HT}pin=${XXX}${HT}cardno=${XXX}${HT}addrtype=${XXX}${HT}eventaddr=${XXX}${HT}event=${XXX}${HT}inou
tstatus=${XXX}${HT}verifytype=${XXX}
Annotation：
HTTPrequestmethod：POSTmethod
URI:/iclock/cdata
HTTPprotocolversion：1.1
ClientConfigurationInformation：
SN：${Required}serialnumberofclient
AuthType=device：backgroundglobalanti-submarine
Hostheaderfield：${Required}
Content-Lengthheaderfield：${Required}
Otherheaderfield：${Optional}
Requestentity：eventrecorddata
time：time,formatisYYYY-MM-DDHH:MM:SS
pin：employeenumber,itis0whentransferempty
cardno：cardnumber
addrtype： eventtype，whoseevent
value meaning
129

1 Device
2 Door
3 Reader
4 Auxiliaryinput
5 Auxiliaryoutput
eventaddr：Eventaddress,ifitisdevice,canbedeviceaddress,ifreader,canbereaderaddress.Nowonlydoorisused.
event：eventtype
inoutstatus：inandoutstatus,indoororoutdoor
verifytype：verificationtype
Serverresponseasnormal
Whenuserinformationexists,theresponseinformationisasfollows：
HTTP/1.1200OK
Date:${XXX}
Content-Length:${XXX}
……
AUTH=${XXX}${CR}${LF}time=${XXX}${HT}pin=${XXX}${HT}cardno=${XXX}${HT}addrtype=${XXX}${HT}eventaddr=${XXX}${HT}
event=${XXX}${HT}inoutstatus=${XXX}${HT}verifytype=${XXX}${CR}${LF}CONTROL$(SP)DEVICE$(SP)AABBCCDDEE
Annotation：
Thefirstline
AUTH：Indicateswhetherthevalidationwassuccessful
value meaning
SUCCESS success
FAILED failed
TIMEOUT timeout
Thesecondline
Theoriginaleventrecordoftherequest
Thethirdline
Aftersuccessfulverification,thecorrespondingcontrollerinstructionsaredetailedin"CONTROLDEVICEControlClass
Command"
130

14.Appendix
Appendix 1 Command return value description
|returnvalue|description|
|---|---|
|>=0|success|
|-1|Commandfailedtosend|
|-2|commandnoresponse|
|-3|Insufficientcachingrequired|
|-4|Decompressionfailed|
|-5|Wronglengthofdataread|
|-6|Thelengthofdecompressionisinconsistentwiththeexpectedlength|
|-7|commandrepeat|
|-8|Connectionnotauthorized|
|-9|dataerror,CRCcheckfailed|
|-10|dataerror,dataapicannotresolve|
|-11|dataparametererror|
|-12|commandexecutionerror|
|-13|Commanderror,nocommand|
|-14|Errorofcommunicationpassword|
|-15|Writefilefailed|
|-16|readfilefailed|
|-17|filedoesnotexist|
|-18|Noroomforequipment|
|-19|Checksumerror|
|-20|Thelengthofdatareceivedisnotconsistentwiththelengthofdatagiven.|
|-21|Platformparametersarenotsetinthedevice|
|-22|Firmwareupgrades,incomingfirmwareplatformsareinconsistentwithlocalplatforms|
|-23|Firmwareupgrades,firmwareversionsolderthanfirmwareversionsindevices|
|-24|Upgradedfileidentificationerror|
|-25|Firmwareupgrade,incomingfilenameiswrong,thatisnotemfw.cfg|
|-26|Thelengthofthefingerprinttemplateis0|
|-27|TheincomingfingerprinttemplatePINnumberiswrongandnousercanbefound.|
|-28|Executionofopeningorderduringopeningperiod|
|[-400,-100]pullsdkInternalreturnvalue||
|-100|Tablestructuredoesnotexist|
|-101|Intablestructure,conditionfieldsdonotexist|
|-102|Thetotalnumberoffieldsisinconsistent|
|-103|Inconsistentfieldranking|
|-104|Real-timeeventdataerror|
|-105|Dataerrorwhenparsingdata|
|-106|Dataoverflow,downloaddataover4M|
|-107|Failtoobtaintablestructure|
|-108|InvalidOPTIONSoption|
|-201|LoadLibraryfailed|
|-202|Invokeinterfacefailed|
|-203|CommunicationInitializationFailed|
|-206|Serialportproxyfailstostartbecausetheserialportdoesnotexistortheserialportisoccupied|
|-301|FailedtogetTCP/IPversion|
|[*,-600]Returnvalueuniquetopushcommunication[Someoftheabovereturnvaluescannotberedefined]
||
|-601|Retention,internaluseoffirmware|
131

|-603|Internalerror:handleinvalid|
|-604|Insufficientdevicememory|
|-609|Internalerror:handleinvalid|
|-612|Failuretosavedeviceparameters|
|-614|Failuretocancelalarmremotely|
|-615|Remoterestartfailed|
|-616|Remotenormalopenorcancelnormalopenfailure|
|-618|URLformaterror|
|-619|Firmwareinternalerror:nullentry|
|-620|Errorindataformatsentbyserver|
|-621|Tablestructuredoesnotsupportthisfield|
|-628|mainFailedtoloadfingerprintsintomemory|
|-629|Tablenameerror|
|-630|Failedtoexecuteshellcommand|
|-631|base64Incorrectlength|
|-632|Filenameerror|
|||
|-701|Retention,internaluseoffirmware|
|-702|Retention,internaluseoffirmware|
|-703|Retention,internaluseoffirmware|
|-704|Retention,internaluseoffirmware|
|-705|Retention,internaluseoffirmware|
|-706|Retention,internaluseoffirmware|
|-707|Retention,internaluseoffirmware|
|-708|Firmwaredoesnotsupportthiscommand|
|-709|Failedtouploadoptions|
|-720|Failuretoupgradefirmware|
|-721|Devicedownloadfile|
|-722|Failuretouploaddatatosoftware|
|-723|Retention,internaluseoffirmware|
|-724|Retention,internaluseoffirmware|
|-725|Equipmentwaitingresulttimeout|
|-726|ServerreturnsHTTPerror|
|-727|Retention,internaluseoffirmware|
|-728|Failuretouploadtabledatanumber|
|-729|Retention,internaluseoffirmware|
|-730|Servernoresponse|
|-731|Dataexceptionreceivedbyserver|
|-732|Retention,internaluseoffirmware|
|-801|Commandformaterror,commandformat[cmd:serialnumber:command]|
Appendix 2 Real Event Description
EventCodeDescription：0-19、200-253arenormalevents，20-99areexceptionalevents，100-199are
alarmingevents
|Eventcode|Originaldescription|Eventmergedescription|Remarks|
|---|---|---|---|
|0|Normallyswipethecardandopenthedoor|NormalValidationOpen|0、14、17Eventcodemerge,the
samemeaning|
|1|Cardswipeduringopenperiod|Verificationwithinopentimeperiod|1、16Eventcodemerge,thesame
meaning|
132

|2|Firstpersonopensthedoor(swipesthecard)|Firstpersonopensthedoor|2、18、19Eventcodemerge,
thesamemeaning|
|3|Mutiplepersonopenthedoor(swipethecard)|mutiplepersonopenthedoor|3、15、203Eventcode
merge,thesamemeaning|
|4|Emergencypasswordopenthedoor|Emergencypasswordopenthedoor||
|5|Openthedoorregularly|Openthedoorregularly||
|6|Triggerlinkage|Triggerlinkage|Valueofvalidationmethodinlinkageeventrecordisspecificeventtype
|
|7|Cancelalarm|Cancelalarm||
|8|Remotedooropening|Remotedooropening||
|9|Remotedoorclosing|Remotedoorclosing||
|10|Forbidtheopentimeoftheday|Forbidtheopentimeoftheday||
|11|Turnontheopentimeoftheday|Turnontheopentimeoftheday||
|12|Auxiliaryoutputremoteopeningg|Auxiliaryoutputremoteopening||
|13|Auxiliaryoutputremoteclosing|Auxiliaryoutputremoteclosing||
|14|Normallyopenthedoorbyfingerprint|NormalValidationOpen|0、14、17Eventcodemerge,thesame
meaning|
|15|Mutiplepersonopenthedoor(pressthefingerprint)|Mutiplepersonopenthedoor|3、15、203Event
codemerge,thesamemeaning|
|16|Pressfingerprintduringopeningperiod|Verificaitonduringopeningperiod|1、16Eventcodemerge,the
samemeaning|
|17|Cardandfingerprintopenthedoor|verificationasnormalopenthedoor|0、14、17Eventcodemerge,the
samemeaning|
|18|firstpersonopenthedoor(pressfingerprint)|firstpersonopenthedoor|2、18、19Eventcodemerge,the
samemeaning|
|19|firstpersonopenthedoor(cardandfingerprint)|firstpersonopentehdoor|2、18、19Eventcodemerge,
thesamemeaning|
|20|Shortswipeinterval|Shortoperateinterval|20、31、50Eventcodemerge,thesamemeaning|
|21|Invalidtimeperiod(CardSwipe)|Invalidtimeperiodverification|21、35、49Eventcodemerge,thesame
meaning|
|22|Invalidtimeperiod|Invalidtimeperiod||
|23|Illegalaccess|Illegalaccess||
|24|Antisubmarine|Antisubmarine||
|25|Interlock|Interlock||
|26|mutipleverification(CardSwipe)|mutipleverificationwaiting|26、32、51Eventcodemerge,thesame
meaning|
|27|Cardnotregistered|Unregisteredpersons|27、30、34Eventcodemerge,thesamemeaning|
133

|28|Dooropeningtimeout|Dooropeningtimeout||
|29|effectivetimeofcardisover|effectivetimeofpersonisover|29、33、53Eventcodemerge,thesame
meaning|
|30|Passworderror|Unregisteredpersons|27、30、34Eventcodemerge,thesamemeaning|
|31|Tooshortoffingerprintinterval|Operationintervalistooshort|20、31、50Eventcodemerge,thesame
meaning|
|32|Multipersonverification(pressfingerprint)|Multi-personverificationwaiting|26、32、51Eventcode
merge,thesamemeaning|
|33|effectivetimeoffingerprintisover|effectivetimeofpersonisover|29、33、53Eventcodemerge,the
samemeaning|
|34|Unregisteredfingerprints|Unregisteredpersons|27、30、34Eventcodemerge,thesamemeaning|
|35|Invalidtimeperiodofthedoor(pressfingerprint)|Validationopeningofdoorininvalidtimeperiod|21、
35、49Eventcodemerge,thesamemeaning|
|36|Validationopeningofdoorininvalidtimeperiod(pressdooropenbutton)|Validationopeningofdoorin
invalidtimeperiod(pressdooropenbutton)||
|37|Oftenopentimecannotclosethedoor|Oftenopentimecannotclosethedoor||
|38|Thecardhasbeenreportedmissing|Thecardhasbeenreportedmissing.||
|39|Blacklist|Blacklist||
|40|Multi-personauthenticationfailure(pressfingerprint)|Multi-personauthenticationfailure|40、48、52
Eventcodemerge,thesamemeaning|
|41|Errorinverificationmethod|Errorinverificationmethod||
|42|WiegandFormatError|WiegandFormatError||
|||||
|44|Backgroundvalidationfailed|Backgroundvalidationfailed||
|45|Backgroundvalidationtimeout|Backgroundvalidationtimeout||
|||||
|47|Failedtosendcommand|Failedtosendcommand||
|48|Multi-personauthenticationfailure (CardSwipe)|Multi-personauthenticationfailure|40、48、52Event
codemerge,thesamemeaning|
|49|Effectiveperiodofdoorisover(password)|nottheeffectivetimeofdooranddooropen|21、35、49
Eventcodemerge,thesamemeaning|
|50|Passwordintervaltooshort|Passwordintervaltooshort|20、31、50Eventcodemerge,thesame
meaning|
|51|Multi-personverification(password)|Multi-personverification(password)waiting|26、32、51Eventcode
merge,thesamemeaning|
|52|Multi-personverificationfailed(password)|多人验证失败|40、48、52Eventcodemerge,thesame
meaning|
134

|53|Effectiveperiodofpasswordisover|Effectiveperiodofpersonisover|29、33、53Eventcodemerge,the
samemeaning|
|54|Batteryvoltageistoolow|Batteryvoltageistoolow||
|55|Replacebatteriesimmediately|Replacebatteriesimmediately||
|56|Illegaloperation|Illegaloperation||
|57|Backuppower|Backuppower||
|58|Alarmofopenstatus|Alarmofopenstatus||
|59|Illegalmanagement|Illegalmanagement||
|60|Doorhasbeenlockedfrominside|Doorhasbeenlockedfrominside||
|61|Repeatverification|Repeatverification||
|62|Forbiddenuser|Forbiddenuser||
|||||
|100|Alarmofpreventingdemolition|Alarmofpreventingdemolition||
|101|Coercionpasswordtoopenthedoor|Alarmofcoercionpassworddooropening|101、103Eventcode
merge,thesamemeaning|
|102|Thedoorwasaccidentallyopened|Thedoorwasaccidentallyopened||
|103|Coercionfingerprinttoopenthedoor|Alarmofcoercionpassworddooropening|101、103Eventcode
merge,thesamemeaning|
|104|Alarmofinvalidcard|Alarmofinvalidcard||
|105|Networkoffline|Unabletoconnecttoserver||
|106|Batterylosepower|Batterylosepower||
|107|Electricsupplylosepower|Electricsupplylosepower||
|108|Unabletoconnectmaincontroller|Unabletoconnectmaincontroller||
|||||
|200|Doorhasbeenopened|Doorhasbeenopened||
|201|Doorhasbeenclosed|Doorhasbeenclosed||
|202|Openthedoorbypressingtheexitbutton|Openthedoorbypressingtheexitbutton||
|203|Multiplepersonopenthedoor(cardandfingerprint)|Multiplepersonopenthedoor|3、15、203Event
codemerge,thesamemeaning|
|204|Endofthedooropenperiod|Endofthedooropenperiod||
|205|Opendoorsremotely|Opendoorsremotely||
|206|Devicestartup|Devicestartup||
|207|Openthedoorthroughpressingthepassword|Openthedoorthroughpressingthepassword||
|208|Superuseropensthedoor|Superuseropensthedoor||
|209|Triggertheexitbutton(locked)|Triggertheexitbutton(locked)||
|210|Startfireproofdooropen|Startfireproofdooropen||
|211|SuperUserClosethedoor|SuperUserClosethedoor||
|212|Startelevatorcontrolfunction|Startelevatorcontrolfunction||
135

|213|Shutdownelevatorcontrolfunction|Shutdownelevatorcontrolfunction||
|214|Successfulconnectiontoserver|Successfulconnectiontoserver||
|215|Firstcardopenthedoor(password)|Firstcardopenthedoor(password)||
|216|Pressthepasswordduringtheopeningperiod|Pressthepasswordduringtheopeningperiod||
|217|Successfulconnectiontomaincontroller|Successfulconnectiontomaincontroller||
|218|PassthroughIDcard|PassthroughIDcard||
|||||
|220|Auxiliaryinputpointdisconnection|Auxiliaryinputpointdisconnection||
|221|Auxiliaryinputshortcircuit|Auxiliaryinputshortcircuit||
|222|Backgroundverificationsuccessful|Backgroundverificationsuccessful||
|223|Backgroundverification|Backgroundverification||
|||||
|225|Auxiliaryinputpointisnormal|Auxiliaryinputpointisnormal||
|226|Auxiliaryinputpointtrigger|Auxiliaryinputpointtrigger||
|227|Doordoubleopen|Doordoubleopen||
|228|Doordoubleclose|Doordoubleclose||
|229|Auxiliaryoutputtimingopen|Auxiliaryoutputtimingopen||
|230|Auxiliaryoutputtimingclosetheopenstatus|Auxiliaryoutputtimingclosetheopenstatus||
|231|IPCfirmwarelinkageevents|IPCfirmwarelinkageevents|Valueofvalidationmethodinlinkageevent
recordisspecificeventtype|
|232|Verificationpassed|Verificationpassed||
|||||
|237|Auxiliaryinputdoesnotoperatewithinaperiodoftime|Auxiliaryinputdoesnotoperatewithina
periodoftime||
|||||
|254|Definitionofextendedeventnumber|Definitionofextendedeventnumber|Duetothelackof0-255,
254asthedefinitionofextendedeventnumberlocation,newfirmwaresupport|
|255|Doorstatus|Doorstatus||
Appendix 3 Description of verification method code
Forexample:valueofVerifyStylesisFB1E1F00（11111011000111100001111100000000）：
|---|---|
|Correspondingbinary|1|1|1|1|1|0|1|1|0|0|0|1|1|1|1|0|...|
|Correspondinglocation|0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15|...|
Forexample,thecorrespondsbinarynumberofposition15is0,whichmeansfaceverificationisnot
supported.（valueoffaceverificationis15）
136

|Verificationmethod|Description|
|---|---|
|0|Fingervein,face,fingerprintorpassword(automaticrecognition)|
|1|Onlyfingerprint|
|2|Employeenumberverification|
|3|Onlypassword|
|4|Onlycard|
|5|fingerprintorpassword|
|6|Fingerprintorcard|
|7|Cardorpassword|
|8|Employeenumberandfingerprint|
|9|Fingerprintandpassword|
|10|Cardandfingerprint|
|11|Cardandpassword|
|12|Fingerprintandpassword,card|
|13|Employeenumberandfingerprint,password|
|14|EmployeenumberandfingerprintorCardandfingerprint|
|15|Face|
|16|Faceandfingerprint|
|17|Faceandpassword|
|18|Faceandcard|
|19|Faceandfingerprint,card|
|20|faceandfingerprint,password|
|21|Fingervein|
|22|Fingerveinandpassword|
|23|Fingerveinandcard|
|24|Fingerveinandpassword,card|
|200|Others|
Appendix 4 Language number
|Languagenumber|Meanings|
|-----|----|
|83|SimplifiedChinese|
|69|English|
|97|Spanish|
|70|French|
|66|Arabic|
|80|Portuguese|
137

|82|Russian|
|71|German|
|65|Farsi|
|76|Thai|
|73|Indonesian|
|74|Japanese|
|75|Korean|
|86|Vietnamese|
|116|Turkishlanguage|
|72|Hebrew|
|90|Czech|
|68|Dutch|
|105|Italian|
|89|Slovak|
|103|Greeklanguage|
|112|Polishlanguage|
|84|TraditionalChinese|
138

Appendix 5 An algorithm for converting into seconds
Zhongkongalgorithm:Analgorithmforconvertingyears,months,days,hours,minutesandsecondsinto
seconds.
unsignedintOldEncodeTime(intyear,intmon,intday,inthour,intmin,intsec)
{
unsignedinttt;
tt=((year-2000)*12*31+((mon-1)*31)+day-1)*(24*60*60)
+(hour*60+min)*60+sec;
returntt;
}
Appendix 6 An algorithm for converting into date
Zhongkongalgorithm:Analgorithmforconvertingsecondsintoyears,months,days,hours,minutesand
seconds.
voidOldDecodeTime(unsignedinttt,int*year,int*mon,int*day,int*hour,int*min,int*sec)
{
*sec=tt%60;
tt/=60;
*min=tt%60;
tt/=60;
*hour=tt%24;
tt/=24;
*day=tt%31+1;
tt/=31;
*mon=tt%12+1;
tt/=12;
*year=tt+2000;
139

}
Appendix 7 Device type and corresponding models
|Valueofdevicetype|Correspondingmodels|
|-----|----|
|1|C3-200|
|2|C3-400|
|3|C4-400|
|4|C3-100|
|5|C4-200、INBIO280|
|6|C4（Door4turntodoor2） |
|7|C3（Door4turntodoor2） |
|8|C3-160、INBIO160|
|9|C3-260、INBIO260|
|10|C3-460、INBIO460|
|23|C5-100|
|24|C5-200|
|25|C5-400|
|26|INBIO5-100|
|27|INBIO5-200|
|28|INBIO5-400|
|40|BIOIR9000|
|101|Integratedmachine|
|102|Fingervein|
|103|iface7|
|301|Wirelesslock|
140

Appendix 8 Antisubmarine value
|Antisubmarinevalue|Description|
|-----|----|
|0|Noantisubmarine|
|1|Antisubmarineofdoor1anddoor2|
|2|Antisubmarineofdoor3anddoor4|
|3|Antisubmarineofdoor1anddoor2，antisubmarineofdoor3anddoor4|
|4|Antisubmarineofdoor1ordoor2anddoor3ordoor4|
|5|Antisubmarineofdoor1anddoor2ordoor3|
|6|Antisubmarineofdoor1anddoor2ordoor3ordoor4|
|16|Antisubmarineinreader1|
|32|Antisubmarineinreader2|
|48|Antisubmarineofreader1andreader2atthesametime|
|64|Antisubmarineinreader3|
|80|Antisubmarineofreader1andreader3atthesametime|
|96|Antisubmarineofreader2andreader3atthesametime|
|112|Antisubmarineofreader1andreader2,reader3atthesametime|
|128|Antisubmarineinreader4|
|144|Antisubmarineofreader1andreader4atthesametime|
|160|Antisubmarineofreader2andreader4atthesametime|
|176|Antisubmarineofreader1andreader2,reader4atthesametime|
|196|Antisubmarineofreader3andreader4atthesametime|
|208|Antisubmarineofreader1andreader3,reader4atthesametime|
|224|Antisubmarineofreader2andreader3,reader4atthesametime|
|240|Antisubmarineofreader1,reader2,reader3andreader4atthesametime|
141

Appendix 9 Interlocking value
|Interlockingvalue|Description|
|-----|----|
|0|No|
|1|Interlockbetweendoor1anddoor2|
|2|Interlockbetweendoor3anddoor4|
|3|Interlockbetweendoor1door2anddoor3|
|4|Interlockbetweendoor1anddoor2orInterlockbetweendoor3anddoor4|
|5|Interlockbetweendoor1,door2,door3anddoor4|
142

Appendix 10 Access control parameter table
|Parameternameofdoorparametertable|Description|
|-----|----|
|DoorAutoMatch|AutomaticmatchingofWiegandformat,0meanscustomdefine,1meansautomatic
maching|
|DoorDrivertime|Timeoflockdrive|
|DoorKeepOpenTimeZone|Timeperiodofdooropen,0meansnoopen|
|DoorCancelKeepOpenDelay|Cancelopentime,(linuxyear)*10000+(linuxmonth)*100+day|
|DoorValidTZ|Effectivetimeperiodofthedoor|
|DoorSupperPassWord|Emergencypassword,maximum8bits|
|DoorIntertime|Cardcreditinterval(second),defaulttobe2seconds|
|DoorVerifyType|Dooropeningmethod,see[appendix3verificationmethodtable]|
|DoorSensorType|Gatemagnetismtype,0meansno,1open,2close|
|DoorDetectortime|Doormagnetismdelay(second),0meansdelaynoalarm,>0meansdelayalarm|
|DoorCloseAndLock|Closethedoorandlockback,1enable,0disable,defaulttobe1|
|DoorReaderType|Readertype|
|DoorForcePassWord|Coercioncode,maximum6bits|
|DoorInTimeAPB|Antisubmarinepenetrationtime(second)|
|DoorREXInput|Statusofexitbutton,1:unlock(defaulttobeunlock)0:lock|
|DoorREXTimeOut|Delayofexitbutton(second),delayofdoorlockafterkeybuttontimingswitchoccurs|
|WiegandIDIn|Wiegandinputtype|
|WiegandID|Wiegandoutputtype|
|DoorDelayOpenTime|Dooropendelay,opendelayafterverification|
|ExtDoorDelayDrivertime|Forthedisabled,extendpassagetime(second)|
|DoorMultiCardInterTime|Intervalofmultiplepersondooropenoperation(second)|
|DoorFirstCardOpenDoor|Firstcardopen,0:disable1:firstopen2:firstcardactivation|
|DoorMultiCardOpenDoor|Multiplecardopen,0:disable1:enable|
|DoorDisable|Doorenableordisable,1:enable,0:disable|
|DoorInOutAntiPassback|Singledoorinandoutantisubmarine,0:noantisubmarine,1:inantisubmarine,2:
outantisubmarine,3:inandoutantisubmarine|
|DoorMaskFlag|Doorlock,1:lock|
143

Appendix 11 Reader parameter table
|Parameternameofreaderparametertable|Description|
|-----|----|
|IdentityCardVerifyMode|0:normalmode;1:IDcardmode|
Appendix 12 Device parameter table
|Parameternameofdeviceparametertable|Description|
|-----|----|
|DSTOn|Daylight-savingtimefunction|
|CurTimeMode|Currentmode,1meansdaylight-savingtimefunctioncurrently,2meansnotdaylitht-saving
timecurrently|
|DLSTMode|Daylight-savingtimemode|
|IPAddress|IPaddress|
|GATEIPAddress|Gateway|
|NetMask|Subnetmask|
|BackupTime|Timelybackupofeventrecords,Accuracy:hour|
|DelRecord|Deleterecordnumber,deletethenumberofeventrecordsaftertheeventrecordisfull|
|MachineTZ|Timezone|
|AntiPassback|Antisubmarine,see[appenxix8]|
|InterLock|Interlock,see[appendix9]|
144

Appendix 13 Rule of Protocol Version
 Publishedversionofprotocol：
3.0.1
 Device：
Thedevicepushestheversionofthecurrentlyusedprotocoltotheserverthroughthefollowingprotocol
GET/iclock/cdata?SN=${SerialNumber}&options=all&pushver=${XXX}
Forthisrequest,theserverreturnstotheserverwhichpublishingprotocolversionisusedfordevelopment
andreturnstheprotocolversiontothedevice.
PushProtVer=xxx,ifthisparameterisnotreturned,thedefaultprotocolversionusedbythedeviceserveris
3.0.1
Thedeviceusethelowerversion,aftercomparingtheprotocolversioncurrentlyusedbypushcomparedwith
theprotocolversionreturnedbytheserver.
 Server：
Theserverobtainstheprotocolversionusedbydevice-sidepushaccordingtothefollowingrequest.Ifthereis
nopushverfield,thedevicedefaulttousesthe3.0.1versionprotocol.
GET/iclock/cdata?SN=${SerialNumber}&options=all&pushver=${XXX}
Theserverneedstoreturnwhichreleaseprotocolversionthesoftwareuses:
PushProtVer=xxx
Theserverusethelowerversionaccordingtotheprotocolversionusedbythesoftwareandtheprotocol
versionuploadedbythedevice.
145

| Appendix | 14  |     |
| -------- | --- | --- |
Parameter CmdFormat
 ValuemeaningofCmdFormatparameter,thereisnodefaulttobe0ofthisparameter.
Whenthevalueis0,formatasfollowing:
C:XXX:COMMAND……
Whenthevalueis1,formatasfollowing:
DataType=1,SN=%s,Priority=%d,CmdID=%s,CmdDesc=%s
Annotation:
DataType:datatype,defaulttobe1
SN:Commandsaredistributedtothespecifiedserialnumber
Priority：CommandPriority,defaulttobe0
CmdID:commandID
Forexample
DataType=1,SN=123456789,CmdID=295,CmdDesc=C:295:DATAUPDATEuserCardNo= Pin=1
| Password=234 | Group=0StartTime=0EndTime=0 | Name= Privilege=0 |
| ------------ | --------------------------- | ----------------- |
DataType=1,SN=DDG7012017010600049,CmdID=295,CmdDesc=C:295:DATAUPDATEDoorParameters
ID=1 Name=DoorAutoMatch Value=1DevID=1
| ID=1 Name=DoorDrivertimeValue=5DevID=1 |                |         |
| -------------------------------------- | -------------- | ------- |
| ID=1 Name=DoorKeepOpenTimeZone         | Value=0DevID=1 |         |
| ID=1 Name=DoorValidTZ                  | Value=1DevID=1 |         |
| ID=1 Name=DoorSupperPassWordValue=     |                | DevID=1 |
ForCmdFormat=1，allthecommandlikeC:XXX:COMMANDneedtoaddfollowingprefixdata
DataType=1,SN=%s,Priority=%d,CmdID=%s,CmdDesc=
146

Appendix 15 Multilevel Control
MultilevelControlEffectChart
DescriptionofMultilevelControlParameter
 MultiStageControlFunOn//=1turnon=0turnoff,turnonmultilevelcontrolfunction,defaulttobe0
 MasterControlOn//=1maincontrollerturnonturnonmaincontroller=0turnoffmaincontroller,default
tobe0
 SubControlOn//=1turnonsubcontroller=0turnoffsubcontroller,defaulttobe0
ConfigurationofApplication
 Non-multileveldevice,see[appendix7]
•MultiStageControlFunOn、SubControlOn、MasterControlOnnotexistorequaltofollowingvalue
•MultiStageControlFunOn=1orMultiStageControlFunOn=0
•SubControlOn=0
•MasterControlOn=0
 SubController
147

•MultiStageControlFunOn=1
•SubControlOn=1
•MasterControlOn=0
 Maincontroller
•MultiStageControlFunOn=1
•MasterControlOn=1
•SubControlOn=0
148

Appendix 16 Program of Data Encryption
KeyExchangeProgrammeofDataEncryption
•Algorithm:Theencryptedalgorithmlibrarywillbeencapsulateduniformly,andthealgorithmlibraryusedby
theequipmentwillbestaticlibrary.
•Programme：
a) Initializationofasymmetricallyencryptedofpublicandprivatekeyswhendevicesandserversare
reconnected
b) Exchangepublickeybetweendevicesandservers：
■thedevicesendthepublickeyP1totheserver.
■serverreturnserverpublickeyP2tothedevice.
■completetheexchangeofpublickey.BothofthedevicesandtheservershavepublickeyP1and
P2.
c)exchangefactorbetweenthedevicesandtheservers：
■thedevicegenerationfactorR1andsendittotheserverthroughthepublickeyencryption.
■serverssolvedevicefactorR1withserverprivatekey
■servergenerationfactorR2andsentittothedevicethroughpublickeyencryption
■devicesolvingserverfactorbydeviceprivatekeyR2
■completethefactorexchange,bothofthedevicesandservershavefactorsR1,R2
d)bothofdevicesandservershavefactorsR1andR2,andthenthedevicesandserversusethesame
obfuscationalgorithmtogeneratesessionkeys(sessionKey),whicharethenusedassymmetricallyencrypted
keysfordatatransmission.
149

CompatibilityProgramme
Compatibilityisachievedaccordingtotheprotocolversionusedbythedevicesandservers,situationsas
follow:
•Situation1
150

•Situation2
151

Annotation：
a)ThedevicedetermineswhethertouseHTTPSorHTTPaccordingtotheserveraddress.
b)PushProtVerisaddedinthefirstrequestprotocolheaderofthedevicetoindicatewhichprotocolversion
thesoftwarewasdevelopedbasedon.Theprotocolversionsofthedeviceandtheserverarethelowest,and
theycommunicatewitheachotheraccordingtothelowestprotocolversions.
Situation1：Whentheprotocolversionsofserversanddevicesarenotallsupported,datacommunication
isusedforplaintexttransmission.。
Situation2：Settingaprotocolversionsupportsdataencryption.Whenbothserveranddeviceversions
supportdataencryption,adataencryptionprogrammeisused.
Theorderofinteractionisasfollows：
■ThenewprotocolexchangesthepublickeysP1andP2ofdevicesandservers.
■ThenewprotocolexchangesthefactorsR1andR2ofdevicesandservers.
■Thecommunicationdatasignatureischeckedbycrc32.Boththedeviceandtheserverhavethefactors
R1andR2.Thenthedeviceandtheserverusethesameobfuscationalgorithmtogeneratethesession
key(sessionKey),whichisusedasthesymmetricalencryptionkeyforthetransmitteddata.
152