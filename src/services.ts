export type Service = {
  id: string;
  name: string;
  description: string;
  href?: string;
  available: boolean;
  permission: string;
  /** Same-origin Portal route (use React Router Link) */
  internal?: boolean;
};

function url(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

const investmentUrl = url(import.meta.env.VITE_INVESTMENT_URL) ?? '/Investment/';
const goldAgentUrl = url(import.meta.env.VITE_GOLD_AGENT_URL) ?? '/gold/';
const goldAgentV2Url = url(import.meta.env.VITE_GOLD_AGENT_V2_URL) ?? '/gold-v2/';
const tripPlannerUrl = url(import.meta.env.VITE_TRIP_PLANNER_URL) ?? '/trip/';

export const services: Service[] = [
  {
    id: 'admin',
    name: 'Admin',
    description: 'จัดการผู้ใช้ บทบาท และสิทธิ์เข้าถึงบริการ',
    href: '/admin',
    available: true,
    permission: 'admin:access',
    internal: true,
  },
  {
    id: 'investment',
    name: 'บันทึกการลงทุน',
    description: 'แลกเงิน ซื้อขายหุ้นไทย/นอก ปันผล และภาพรวมพอร์ต',
    href: investmentUrl,
    available: true,
    permission: 'service:investment',
  },
  {
    id: 'gold-agent',
    name: 'Gold Agent',
    description: 'ราคาทองคำ สัญญาณเทรด และกราฟแท่งเทียน',
    href: goldAgentUrl,
    available: true,
    permission: 'service:gold-agent',
  },
  {
    id: 'gold-agent-v2',
    name: 'Gold Agent v2',
    description: 'ชุดทดลอง Skills, MCP และอนุมัติออเดอร์ แยกจาก Gold Agent',
    href: goldAgentV2Url,
    available: true,
    permission: 'service:gold-agent',
  },
  {
    id: 'trip-planner',
    name: 'Trip Planner',
    description: 'วางแผนทริปหลายวัน ส่งออก Word',
    href: tripPlannerUrl,
    available: true,
    permission: 'service:trip-planner',
  },
  {
    id: 'discord',
    name: 'Discord Bot',
    description: 'สถานะบอท รายชื่อสมาชิก ประกาศตามเวลา และล็อก',
    href: '/discord',
    available: true,
    permission: 'service:discord',
    internal: true,
  },
];
