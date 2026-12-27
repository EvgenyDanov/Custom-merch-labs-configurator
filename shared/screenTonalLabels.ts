/** Names describe estimated physical ink roles, not generated separation masks. */
export function screenTonalRoleLabel(role:string|undefined):string {
  switch(role){
    case 'neutral':return 'Серый полутон';
    case 'black':return 'Чёрная краска';
    case 'main':return 'Основная краска';
    case 'shadow':return 'Теневая краска';
    default:return '';
  }
}
