/**
 * Every jid form under which a number may be registered on WhatsApp.
 *
 * Brazil made the ninth digit optional on older lines, and Mexico/Argentina use an optional 1/9
 * prefix, so the same contact answers by two different jids depending on when it was registered.
 * Ref: https://faq.whatsapp.com/1294841057948784
 */
export function getAvailableNumbers(remoteJid: string) {
  const numbersAvailable: string[] = [];

  if (remoteJid.startsWith('+')) {
    remoteJid = remoteJid.slice(1);
  }

  const [number, domain] = remoteJid.split('@');

  // TODO: Se já for @lid, retornar apenas ele mesmo SEM adicionar @domain novamente
  if (domain === 'lid' || domain === 'g.us') {
    return [remoteJid]; // Retorna direto para @lid e @g.us
  }

  // Brazilian numbers. Only lines whose 8 digits start with 6-9 existed before the ninth digit. With 2-5, the 12 digits
  // are a landline and the 13 are a newer mobile: two people, not two forms.
  if (remoteJid.startsWith('55')) {
    const [, area, line] = number.match(/^(55[1-9]{2})9?([6-9]\d{7})$/) ?? [];
    numbersAvailable.push(...(line ? [`${area}9${line}`, `${area}${line}`] : [number]));
  }

  // Mexican/Argentina numbers
  // Ref: https://faq.whatsapp.com/1294841057948784
  else if (number.startsWith('52') || number.startsWith('54')) {
    let prefix = '';
    if (number.startsWith('52')) {
      prefix = '1';
    }
    if (number.startsWith('54')) {
      prefix = '9';
    }

    const numberWithDigit =
      number.slice(2, 3) === prefix && number.length === 13
        ? number
        : `${number.slice(0, 2)}${prefix}${number.slice(2)}`;
    const numberWithoutDigit = number.length === 12 ? number : number.slice(0, 2) + number.slice(3);

    numbersAvailable.push(numberWithDigit);
    numbersAvailable.push(numberWithoutDigit);
  }

  // Other countries
  else {
    numbersAvailable.push(number);
  }

  // TODO: Adiciona @domain apenas para números que não são @lid
  // The number itself always counts: a short 0800 has no ninth digit to add or remove.
  return [...new Set([remoteJid, ...numbersAvailable.map((number) => `${number}@${domain}`)])];
}
