const greeting = 'this is zebra http';
const randomMotds = [
  'beep. that was a good decode.',
  'every barcode has a story. we only read the digits.',
  'stripes are not a fashion choice, they are a protocol.',
  'presentation mode: just wave it, we are watching.',
  'the red light is the aimer. please do not stare into it.',
  'ACK. NAK. ACK. ACK. a love story.',
  'checksum verified. trust established.',
  'it is not a zebra. it is an MS4777. we checked.',
  'EAN-13: thirteen digits, zero mysteries.',
  'QR codes: the barcode that went to art school.',
  'scanned it. still not sure what it was.',
  'hold still. no, the barcode. not you.',
  'decode session timed out. the barcode was shy.',
  'the scanner sees all. well, all within its field of view.',
  'USB CDC: pretending to be a serial port since forever.',
  'ESC s and we are talking SSI.',
  'one scan at a time. 409 for the impatient.',
  'barcode upside down? we do not care. we are omnidirectional.',
  'crumpled label? we have seen worse.',
  'your phone screen is a barcode now. mobile phone mode on.',
  'the beeper volume is set to high. sorry, neighbours.',
  'black and white and read all over.',
  'no barcode was harmed in the making of this request.',
  'a zebra walks into a bar(code).',
  'parameter 138 decides who pulls the trigger.',
  'data matrix: tiny squares, big opinions.',
  'snapshot taken. it is mostly a desk.',
  'the laser is not a laser. it is an imager. we are pedantic.',
  'from stripes to json in milliseconds.',
  'ready to scan!',
  'point. beep. done.',
  'the last scanner service you will ever need.',
  'reading /dev/ttyACM0 with love.',
];

export function getHello(ip: string | undefined, version: string) {
  const cleanIp = ip?.replace(/^::ffff:/, '');
  return {
    message: cleanIp ? `Hi ${cleanIp}, ${greeting}` : greeting,
    writtenBy: ['Marc Rufeis'],
    version,
    motd: randomMotds[Math.floor(Math.random() * randomMotds.length)],
  };
}
