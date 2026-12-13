import './rememberService.css';

export default function RememberService({checked, onChange, disabled, guest}) {
  return <div className="remember-service">
    <label className="remember-service-choice"><input type="checkbox" checked={checked} disabled={disabled}
      onChange={event => onChange(event.target.checked)} />记住我的配置</label>
    <small>勾选并保存后，下次自动使用本机的 Key、接口、模型和计费方式。{guest ? '本机访客共用，请勿在公共设备勾选。' : '仅在私人设备上勾选。'}未勾选时仅当前标签页有效。</small>
  </div>;
}
