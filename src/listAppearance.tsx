import { BookOpen, Briefcase, Folder, Heart, House, Plane, ShoppingCart, Star } from "lucide-react";

export const listIcons = {
  folder: { label: "文件夹", icon: Folder }, work: { label: "工作", icon: Briefcase },
  home: { label: "生活", icon: House }, book: { label: "学习", icon: BookOpen },
  cart: { label: "购物", icon: ShoppingCart }, heart: { label: "健康", icon: Heart },
  star: { label: "收藏", icon: Star }, plane: { label: "旅行", icon: Plane },
};

export const listColors = {
  slate: "灰色", indigo: "靛蓝", blue: "蓝色", teal: "青色",
  green: "绿色", orange: "橙色", rose: "玫红", purple: "紫色",
};

export function ListIcon({ icon, color, size = 17 }: { icon: string; color: string; size?: number }) {
  const Icon = Object.prototype.hasOwnProperty.call(listIcons, icon) ? listIcons[icon as keyof typeof listIcons].icon : Folder;
  const tone = Object.prototype.hasOwnProperty.call(listColors, color) ? color : "slate";
  return <Icon aria-hidden size={size} className={`list-tone-${tone}`} />;
}
