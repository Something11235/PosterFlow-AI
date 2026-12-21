export const effortLabels={auto:'模型默认',none:'关闭',low:'轻度',medium:'中',high:'高',xhigh:'极高',max:'Max'};
export const effortHint='选「模型默认」时由服务商决定。较高的思考强度可能需要更多时间和积分。';

// The platform config lists explicit values. "auto" omits the upstream option.
export function effortOptions(efforts) {
  return ['auto',...efforts.filter(id=>id!=='auto' && Object.hasOwn(effortLabels,id))];
}
