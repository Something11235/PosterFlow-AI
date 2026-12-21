import React, { useContext } from "react";
import { UserRound } from "lucide-react";
import { AccountContext } from "../lib/accountAvatar";
import "./account.css";

export function AccountAvatar() {
  const { name, signedIn, avatar } = useContext(AccountContext);
  return <span className="pf-avatar" aria-hidden="true">
    {avatar.src ? <img src={avatar.src} alt="" /> : signedIn && name ? Array.from(name)[0].toUpperCase() : <UserRound size={19}/>}
  </span>;
}

export default function AccountEntry({ compact = false, mobile = false }) {
  const account = useContext(AccountContext);
  if (!account) return null;
  const { open, signedIn, name } = account;
  const label = signedIn ? "个人中心" : "登录或注册";
  return <button className="pf-account-entry" type="button" onClick={open} data-mobile={mobile}
    aria-label={label} aria-haspopup="dialog" title={signedIn && name ? label + " · " + name : label}>
    <AccountAvatar/>
    {!signedIn && !compact && <span>登录 / 注册</span>}
  </button>;
}
