# sadp-search (В23–В25): types inquiry, inquiry_v32, window 5000 ms, join true
- interfaces: Mullvad 10.168.192.168/255.255.255.255 bcast 10.168.192.168; Ethernet 192.168.0.5/255.255.255.0 bcast 192.168.0.255; Ethernet 192.168.5.1/255.255.255.0 bcast 192.168.5.255; vEthernet (Default Switch) 172.19.64.1/255.255.240.0 bcast 172.19.79.255
- senders: sender 10.168.192.168:56236; sender 192.168.0.5:56237; sender 192.168.5.1:56238; sender 172.19.64.1:56239

## `inquiry`: 2 replies in 5000 ms (own probes echoed: 12)

- from 192.168.0.125:37020: 2 replies (82 ms → listener 0.0.0.0:37020 (joined); 82 ms → sender 192.168.0.5:56237); Uuid echoed: true; Types=inquiry
  - DeviceType=852098, DeviceDescription=F-KD-3323PMC, DeviceSN=F-KD-3323PMC20260629V044840ENGF6564482, MAC=88-de-39-00-00-00, IPv4Address=192.168.0.125, IPv4SubnetMask=255.255.255.0, IPv4Gateway=192.168.0.1, DHCP=false, HttpPort=80, CommandPort=8000, SoftwareVersion=V4.48.40build 260629, Activated=true, PasswordResetAbility=true, SupportMailBox=false, DeviceLock=true
  - fields: Uuid, Types, DeviceType, DeviceDescription, DeviceSN, CommandPort, HttpPort, MAC, IPv4Address, IPv4SubnetMask, IPv4Gateway, DHCP, AnalogChannelNum, DigitalChannelNum, SoftwareVersion, DSPVersion, BootTime, OEMCode, OEMInfo, Encrypt, Activated, PasswordResetAbility, PasswordResetModeSecond, DeviceLock, SupportGUID, SupportSecurityQuestion, SupportHCPlatform, HCPlatformEnable, IsModifyVerificationCode, Salt, SupportRestoreInactive, SupportMailBox, EhomeVer, SpecificDeviceType, DHCPAbility, SDKServerStatus, SDKOverTlsServerStatus, UserName, supportIPv6, supportModifyIPv6, supportEzvizUnbind, supportEzvizUserToken, SADPVersion; 1901 bytes
  - compared with deviceInfo:
    - model `F-KD-3323PMC` vs DeviceDescription `F-KD-3323PMC`: identical true
    - serialNumber (38 chars) vs DeviceSN (38 chars): identical true, DeviceSN is a suffix true, a prefix true, contained true
    - macAddress `88:DE:39:00:00:00` vs MAC `88-de-39-00-00-00`: same digits true
    - firmwareVersion `V4.48.40 build 260629` vs SoftwareVersion `V4.48.40build 260629`; deviceType `ACS` vs DeviceType `852098`

## `inquiry_v32`: 0 replies in 5000 ms (own probes echoed: 24)

