# FreeTouchDeck Local Configurator

This is a local web server proxy designed to run the FreeTouchDeck Configurator (`index.htm`) lightning fast from your PC, while perfectly handling CORS issues and saving your configuration directly to your ESP32 target device.

### Setup Instructions

1. Make sure you have [Node.js](https://nodejs.org/) installed on your computer.
2. Open exactly this folder (`FreeTouchDeck-Local-Web`) in your terminal or command prompt.
3. Open `server.js` in a text editor and change `const ESP_IP = 'http://192.168.1.100';` (on line 13) to match your ESP32's correct IP address on your network.
4. Run `npm install` in your terminal to install the server proxy package (you only need to do this once).
5. Run `npm start` to start the local proxy server.
6. Open your web browser and navigate to `http://localhost:8080`.

You will see the FreeTouchDeck Configurator loading locally, but any modifications or files uploaded will safely push to your ESP over the network!
