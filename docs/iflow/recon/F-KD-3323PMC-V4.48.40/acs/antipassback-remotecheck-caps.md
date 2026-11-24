# Antipassback, удалённая проверка, типы пользователей — возможности (2026-11-12)

Разовая разведка **только чтением** (GET), тестовый терминал F-KD-3323PMC V4.48.40. Ответы capabilities — без персональных данных; `UserInfo/Search` не запрашивался. Поведение (что делает терминал при включении) — не проверено: разведка этапа 7, фаза 3.

```

##### GET /ISAPI/AccessControl/AntiSneakCfg/capabilities?format=json → 200
{
	"AntiSneakCfg":	{
		"enable":	"true,false",
		"startCardReaderNo":	{
			"@min":	0,
			"@max":	2
		}
	}
}

##### GET /ISAPI/AccessControl/AntiSneakCfg?format=json → 200
{
	"AntiSneakCfg":	{
		"enable":	false,
		"startCardReaderNo":	0
	}
}

##### GET /ISAPI/AccessControl/CardReaderAntiSneakCfg/capabilities?format=json → 200
{
	"CardReaderAntiSneakCfg":	{
		"cardReaderNo":	{
			"@min":	1,
			"@max":	2
		},
		"enable":	"true,false",
		"followUpCardReader":	{
			"@min":	1,
			"@max":	2
		}
	}
}

##### GET /ISAPI/AccessControl/CardReaderAntiSneakCfg/1?format=json → 200
{
	"CardReaderAntiSneakCfg":	{
		"enable":	false,
		"followUpCardReader":	[]
	}
}

##### GET /ISAPI/AccessControl/CardReaderAntiSneakCfg/2?format=json → 200
{
	"CardReaderAntiSneakCfg":	{
		"enable":	false,
		"followUpCardReader":	[]
	}
}

##### GET /ISAPI/AccessControl/ClearAntiSneak/capabilities?format=json → 200
{
	"ClearAntiSneak":	{
		"EmployeeNoList":	{
			"maxSize":	32,
			"employeeNo":	{
				"@min":	1,
				"@max":	32
			}
		},
		"clearMode":	{
			"@opt":	["employeeNo", "all"]
		}
	}
}

##### GET /ISAPI/AccessControl/ClearAntiSneakCfg/capabilities?format=json → 200
{
	"ClearAntiSneakCfg":	{
		"ClearFlags":	{
			"antiSneak":	"true,false"
		}
	}
}

##### GET /ISAPI/AccessControl/remoteCheck/capabilities?format=json → 200
{
	"RemoteCheck":	{
		"serialNo":	{
			"@min":	1,
			"@max":	200000000
		},
		"checkResult":	{
			"@opt":	["success", "failed"]
		},
		"info":	{
			"@min":	0,
			"@max":	64
		},
		"audioPrompt":	{
			"@min":	0,
			"@max":	64
		},
		"checkResultPicInfo":	{
			"filePathType":	{
				"@opt":	["URL"]
			},
			"filePath":	{
				"@min":	0,
				"@max":	256
			},
			"resolution":	{
				"@opt":	["480*272"]
			},
			"formatType":	{
				"@opt":	["JPG"]
			}
		}
	}
}

##### GET /ISAPI/AccessControl/RemoteCheck/capabilities?format=json → 200
{
	"RemoteCheck":	{
		"serialNo":	{
			"@min":	1,
			"@max":	200000000
		},
		"checkResult":	{
			"@opt":	["success", "failed"]
		},
		"info":	{
			"@min":	0,
			"@max":	64
		},
		"audioPrompt":	{
			"@min":	0,
			"@max":	64
		},
		"checkResultPicInfo":	{
			"filePathType":	{
				"@opt":	["URL"]
			},
			"filePath":	{
				"@min":	0,
				"@max":	256
			},
			"resolution":	{
				"@opt":	["480*272"]
			},
			"formatType":	{
				"@opt":	["JPG"]
			}
		}
	}
}

##### GET /ISAPI/AccessControl/UserInfo/capabilities?format=json → 200
{
	"UserInfo":	{
		"supportFunction":	{
			"@opt":	"post,delete,put,get,setUp,batchPut"
		},
		"UserInfoSearchCond":	{
			"maxResults":	{
				"@min":	1,
				"@max":	30
			},
			"EmployeeNoList":	{
				"maxSize":	30,
				"employeeNo":	{
					"@min":	1,
					"@max":	32
				}
			},
			"fuzzySearch":	{
				"@min":	0,
				"@max":	128
			},
			"isSupportNumOfFace":	true,
			"isSupportNumOfCard":	true,
			"groupIdList":	{
				"@size":	1,
				"@min":	1,
				"@max":	128
			},
			"hasFace":	{
				"@opt":	[true, false]
			},
			"hasCard":	{
				"@opt":	[true, false]
			}
		},
		"UserInfoDelCond":	{
			"EmployeeNoList":	{
				"maxSize":	30,
				"employeeNo":	{
					"@min":	1,
					"@max":	32
				}
			},
			"loginPassword":	{
				"@min":	8,
				"@max":	16
			}
		},
		"UserInfoBatchPutCond":	{
			"maxUserNum":	16
		},
		"employeeNo":	{
			"@min":	1,
			"@max":	32
		},
		"name":	{
			"@min":	0,
			"@max":	128
		},
		"userType":	{
			"@opt":	"normal,visitor,blackList,custom1,custom2,custom3,custom4,custom5"
		},
		"onlyVerify":	{
			"@opt":	[true, false]
		},
		"Valid":	{
			"enable":	"true,false",
			"beginTime":	{
				"@min":	1,
				"@max":	32
			},
			"endTime":	{
				"@min":	1,
				"@max":	32
			},
			"timeRangeBegin":	"2000-01-01T00:00:00",
			"timeRangeEnd":	"2037-12-31T23:59:59",
			"timeType":	{
				"@opt":	"local"
			}
		},
		"maxBelongGroup":	4,
		"belongGroup":	{
			"@min":	1,
			"@max":	32
		},
		"doorRight":	{
			"@min":	1,
			"@max":	1
		},
		"RightPlan":	{
			"maxSize":	1,
			"doorNo":	{
				"@min":	1,
				"@max":	1
			},
			"maxPlanTemplate":	4,
			"planTemplateNo":	{
				"@min":	1,
				"@max":	1024
			}
		},
		"maxOpenDoorTime":	{
			"@min":	0,
			"@max":	1000
		},
		"openDoorTime":	{
			"@min":	0,
			"@max":	255
		},
		"isSupportModifyOpenDoorTime":	true,
		"roomNumber":	{
			"@min":	0,
			"@max":	9999
		},
		"floorNumber":	{
			"@min":	0,
			"@max":	999
		},
		"localUIRight":	"true,false",
		"linkageUserID":	{
			"@opt":	[1, 2]
		},
		"userVerifyMode":	{
			"@opt":	"cardAndPw,card,faceAndPw,faceAndCard,face,cardOrfaceOrPw,cardOrFace,faceOrPw"
		},
		"purePwdVerifyEnable":	true,
		"gender":	{
			"@opt":	"male,female,unknown"
		},
		"dynamicCode":	{
			"@min":	4,
			"@max":	8
		},
		"callNumbers":	{
			"maxSize":	10,
			"@min":	7,
			"@max":	15
		},
		"floorNumbers":	{
			"maxSize":	10,
			"@min":	0,
			"@max":	999
		},
		"closeDelayEnabled":	"true,false",
		"password":	{
			"@min":	4,
			"@max":	8
		},
		"localPassword":	{
			"@min":	4,
			"@max":	8
		},
		"maxRecordNum":	1500,
		"maxRecordNumByLocalAttendance":	1500,
		"PersonInfoExtends":	{
			"maxSize":	1,
			"value":	{
				"@min":	0,
				"@max":	64
			}
		},
		"groupId":	{
			"@min":	1,
			"@max":	128
		},
		"localAtndPlanTemplateId":	{
			"@min":	1,
			"@max":	128
		}
	}
}

##### GET /ISAPI/AccessControl/CardReaderCfg/capabilities?format=json → 200
{
	"CardReaderCfg":	{
		"cardReaderNo":	{
			"@min":	1,
			"@max":	2
		},
		"enable":	"true,false",
		"cardReaderName":	{
			"@min":	0,
			"@max":	64
		},
		"okLedPolarity":	{
			"@opt":	"cathode,anode"
		},
		"errorLedPolarity":	{
			"@opt":	"cathode,anode"
		},
		"swipeInterval":	{
			"@min":	0,
			"@max":	255
		},
		"pressTimeout":	{
			"@min":	1,
			"@max":	255
		},
		"enableFailAlarm":	"true,false",
		"maxReadCardFailNum":	{
			"@min":	1,
			"@max":	10
		},
		"enableTamperCheck":	"true,false",
		"offlineCheckTime":	{
			"@min":	0,
			"@max":	255
		},
		"faceMatchThresholdN":	{
			"@min":	0,
			"@max":	100
		},
		"faceRecogizeTimeOut":	{
			"@min":	1,
			"@max":	20
		},
		"faceRecogizeInterval":	{
			"@min":	1,
			"@max":	10
		},
		"cardReaderFunction":	{
			"@opt":	"face,card"
		},
		"defaultVerifyMode":	{
			"@opt":	"cardAndPw,card,cardOrPw,fp,fpAndPw,fpOrCard,fpAndCard,fpAndCardAndPw,faceOrFpOrCardOrPw,faceAndFp,faceAndPw,faceAndCard,face,employeeNoAndPw,fpOrPw,employeeNoAndFp,employeeNoAndFpAndPw,faceAndFpAndCard,faceAndPwAndFp,employeeNoAndFace,faceOrfaceAndCard,fpOrface,cardOrfaceOrPw,cardOrFace,cardOrFaceOrFp,faceOrPw,employeeNoAndFaceAndPw,cardOrFaceOrFaceAndCard,iris,faceOrFpOrCardOrPwOrIris,faceOrCardOrPwOrIris,cardOrFpOrFaceOrIris,fpOrFaceOrIrisOrPw,cardOrFpOrIrisOrPw,cardOrIrisOrPw,cardAndIris,fpAndIris,faceAndIris,irisAndPw,cardAndIrisAndPw,faceAndIrisAndPw,cardAndFaceAndIris,Pw,cardOrFpOrPw,faceOrFpOrPw,cardAndVp,faceAndVp,fpAndVp,pwAndVp,remoteControl,remoteControlAndFace,remoteControlOrFace,remoteControlOrCard,remoteControlOrFp,remoteControlOrPw,remoteControlOrCardOrFp,remoteControlOrCardOrFace,remoteControlOrCardOrPw,remoteControlOrFpOrFace,remoteControlOrFpOrPw,remoteControlOrFaceOrPw,remoteControlOrCardOrFpOrFace,remoteControlOrCardOrFpOrPw,remoteControlOrFpOrFaceOrPw,remoteControlOrCardOrFaceOrPw,remoteControlOrCardOrFpOrFaceOrPw,faceOrPPPV,cardOrPPPV,pwOrPPPV,faceOrCardOrPPPV,faceOrPwOrPPPV,faceOrCardOrPwOrPPPV,faceAndPPPV,cardAndPPPV,pwAndPPPV,faceAndCardAndPPPV,faceAndCardAndPwAndPPPV,PPPV,faceAndCardAndPw"
		},
		"cardReaderDescription":	{
			"@min":	1,
			"@max":	16
		},
		"livingBodyDetect":	"true,false",
		"faceMatchThreshold1":	{
			"@min":	0,
			"@max":	100
		},
		"liveDetLevelSet":	{
			"@opt":	"general,enhancive,professional"
		},
		"liveDetAntiAttackCntLimit":	{
			"@min":	1,
			"@max":	255
		},
		"enableLiveDetAntiAttack":	"true,false",
		"faceRecogizeEnable":	{
			"@opt":	"1"
		},
		"enableReverseCardNo":	"true,false",
		"independSwipeIntervals":	{
			"@min":	0,
			"@max":	65535
		},
		"maskFaceMatchThresholdN":	{
			"@min":	0,
			"@max":	100
		},
		"maskFaceMatchThreshold1":	{
			"@min":	0,
			"@max":	100
		}
	}
}

##### GET /ISAPI/AccessControl/CardReaderCfg/1?format=json → 200
{
	"CardReaderCfg":	{
		"enable":	true,
		"cardReaderName":	"",
		"okLedPolarity":	"anode",
		"errorLedPolarity":	"anode",
		"swipeInterval":	0,
		"enableFailAlarm":	false,
		"maxReadCardFailNum":	5,
		"pressTimeout":	10,
		"enableTamperCheck":	true,
		"offlineCheckTime":	0,
		"faceMatchThresholdN":	92,
		"faceRecogizeTimeOut":	3,
		"faceRecogizeInterval":	3,
		"cardReaderFunction":	["face", "card"],
		"cardReaderDescription":	"F-KD-3323PMC",
		"livingBodyDetect":	true,
		"faceMatchThreshold1":	92,
		"liveDetLevelSet":	"general",
		"liveDetAntiAttackCntLimit":	100,
		"enableLiveDetAntiAttack":	true,
		"defaultVerifyMode":	"cardOrfaceOrPw",
		"faceRecogizeEnable":	1,
		"enableReverseCardNo":	false,
		"independSwipeIntervals":	0,
		"maskFaceMatchThresholdN":	88,
		"maskFaceMatchThreshold1":	88
	}
}

##### GET /ISAPI/AccessControl/CardReaderCfg/2?format=json → 200
{
	"CardReaderCfg":	{
		"enable":	true,
		"cardReaderName":	"",
		"okLedPolarity":	"anode",
		"errorLedPolarity":	"anode",
		"swipeInterval":	0,
		"enableFailAlarm":	false,
		"maxReadCardFailNum":	5,
		"pressTimeout":	10,
		"enableTamperCheck":	true,
		"offlineCheckTime":	0,
		"fingerPrintCheckLevel":	5,
		"faceMatchThresholdN":	92,
		"faceRecogizeTimeOut":	3,
		"faceRecogizeInterval":	3,
		"cardReaderFunction":	[],
		"cardReaderDescription":	"WiegandOrOffline",
		"livingBodyDetect":	true,
		"faceMatchThreshold1":	80,
		"liveDetLevelSet":	"general",
		"liveDetAntiAttackCntLimit":	100,
		"enableLiveDetAntiAttack":	true,
		"defaultVerifyMode":	"faceOrFpOrCardOrPw",
		"faceRecogizeEnable":	1,
		"enableReverseCardNo":	false,
		"independSwipeIntervals":	0,
		"maskFaceMatchThresholdN":	88,
		"maskFaceMatchThreshold1":	88
	}
}

##### GET /ISAPI/Event/notification/httpHosts/capabilities → 200
<?xml version="1.0" encoding="UTF-8" ?>
<HttpHostNotificationCap xmlns="http://www.isapi.org/ver20/XMLSchema">
<hostNumber>2</hostNumber>
<urlLen min="0" max="128"/>
<protocolType opt="HTTP,HTTPS,EHome"/>
<parameterFormatType opt="XML,JSON"/>
<addressingFormatType opt="ipaddress,hostname"/>
<hostName min="1" max="64"/>
<ipAddress opt="ipv4"/>
<portNo min="0" max="65535"/>
<userNameLen min="1" max="32"/>
<passwordLen min="8" max="16"/>
<httpAuthenticationMethod opt="MD5digest,none,basic"/>
<SubscribeEventCap>
<heartbeat min="1" max="30"/>
<eventMode opt="all,list"/>
<EventList>
<Event>
<type>AccessControllerEvent</type>
<minorAlarm opt="0x40a,0x40b,0x40c,0x404,0x405,0x40f,0x410"/>
<minorException opt="0x26,0x27,0x400,0x407,0x408,0x428,0x429,0x409,0x40a,0x40f,0x410,0x42a,0x42b,0x44f,0x450,0x960,0x961"/>
<minorOperation opt="0x50,0x5a,0x5d,0x5e,0x70,0x71,0x76,0x77,0x79,0x7a,0x7b,0x7e,0x86,0x87,0xf0,0xf1,0x137,0x138,0x400,0x401,0x402,0x403,0x404,0x405,0x406,0x407,0x40a,0x40b,0x40c,0x40e,0x419,0x41a,0x421,0x422,0x42f,0x430,0x431,0x432,0x433,0x2601,0x41f,0x420,0x436,0x983,0x982"/>
<minorEvent opt="0x1,0x6,0x7,0x8,0x9,0xa,0xb,0xc,0xd,0xe,0xf,0x10,0x11,0x12,0x13,0x14,0x15,0x16,0x17,0x18,0x19,0x1a,0x1b,0x1c,0x1f,0x20,0x21,0x22,0x23,0x24,0x26,0x27,0x31,0x33,0x4b,0x4c,0x50,0x51,0x52,0x5e,0x68,0x75,0x82,0x84,0x8e,0x97,0x98,0x9b,0xa4,0xa8,0xb5,0xc1,0x9f,0xa0,0x2,0x3,0x4,0x5,0x28,0x29,0x2a,0x2b,0x2c,0x2d,0x2e,0x2f,0x30,0x36,0x37,0x38,0x39,0x3a,0x3b,0x3c,0x3d,0x3e,0x3f,0x40,0x41,0x42,0x43,0x44,0x99,0x9a,0xaf,0xb0,0xd0,0xd4,0x813,0xa2,0xa9,0x77,0xa3,0xaa,0xc9,0x9c,0x9d,0xd9,0xe3,0xe4,0xf3,0xf4,0xef,0xe5"/>
<pictureURLType opt="binary,cloudStorageURL"/>
</Event>
<Event>
<type>LocalUserChange</type>
</Event>
</EventList>
</SubscribeEventCap>
</HttpHostNotificationCap>
```
