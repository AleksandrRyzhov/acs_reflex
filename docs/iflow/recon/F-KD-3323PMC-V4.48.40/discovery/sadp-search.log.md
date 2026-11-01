# sadp-search (В23–В25): types inquiry, inquiry_v32, window 5000 ms, join false
- interfaces: Mullvad 10.168.192.168/255.255.255.255 bcast 10.168.192.168; Ethernet 192.168.0.5/255.255.255.0 bcast 192.168.0.255; Ethernet 192.168.5.1/255.255.255.0 bcast 192.168.5.255; vEthernet (Default Switch) 172.19.64.1/255.255.240.0 bcast 172.19.79.255
- senders: sender 10.168.192.168:49821; sender 192.168.0.5:49822; sender 192.168.5.1:49823; sender 172.19.64.1:49824

## `inquiry`: 1 replies in 5000 ms (own probes echoed: 8)

- from 192.168.0.125:37020: 1 replies (14 ms → sender 192.168.0.5:49822); Uuid echoed: true; Types=inquiry
  - DeviceType=852098, DeviceDescription=F-KD-3323PMC, DeviceSN=F-KD-3323PMC20260629V044840ENGF5887433, MAC=88-de-39-00-00-00, IPv4Address=192.168.0.125, IPv4SubnetMask=255.255.255.0, IPv4Gateway=192.168.0.1, DHCP=false, HttpPort=80, CommandPort=8000, SoftwareVersion=V4.48.40build 260629, Activated=true, PasswordResetAbility=true, SupportMailBox=false, DeviceLock=true
  - fields: Uuid, Types, DeviceType, DeviceDescription, DeviceSN, CommandPort, HttpPort, MAC, IPv4Address, IPv4SubnetMask, IPv4Gateway, DHCP, AnalogChannelNum, DigitalChannelNum, SoftwareVersion, DSPVersion, BootTime, OEMCode, OEMInfo, Encrypt, Activated, PasswordResetAbility, PasswordResetModeSecond, DeviceLock, SupportGUID, SupportSecurityQuestion, SupportHCPlatform, HCPlatformEnable, IsModifyVerificationCode, Salt, SupportRestoreInactive, SupportMailBox, EhomeVer, SpecificDeviceType, DHCPAbility, SDKServerStatus, SDKOverTlsServerStatus, UserName, supportIPv6, supportModifyIPv6, supportEzvizUnbind, supportEzvizUserToken, SADPVersion; 1901 bytes

## `inquiry_v32`: 0 replies in 5000 ms (own probes echoed: 16)

