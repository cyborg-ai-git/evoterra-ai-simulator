# EvoTerra AI

[Open the EvoTerra AI simulator on GitHub Pages](https://cyborg-ai-git.github.io/evoterra-ai-simulator/)

Browser robot simulator · BETA 202612031756

The robot model is verified with BLAKE3 and cached in your browser. Returning to the simulator reuses the saved model until it changes or you clear site data.

Open the GitHub Pages site in a WebGL2-capable browser. Review the keyboard map and accept the license and press **OK** to enter full screen. The simulator opens in the Robot view. Choose Front follow to keep the camera ahead of the moving robot. Select **Simulate** to run the autonomous harvest. Use the **Playback** slider for 1× to 10× simulation speed. **Route** displays the numbered visit order and **Mapped hollows** shows depressions observed by the front camera. The camera switches to Front follow when the initial survey finishes. Select **Stop simulation** to drive manually using the arrow keys or WASD. Q and E move sideways. The robot starts seated at **Home**, two metres from the nearest flower, and stands before walking. Select **Go Home** to park there. **Reset simulation** restores the robot, battery and flowers for another run on the same field. The robot also returns there after harvesting or when the estimated energy needed to get back reaches its battery budget.

Select **Crop** in the left sidebar to start a new field. Saffron is the default. The other crop scenarios have their own pickup locations, plant geometry and protected organs. A gold marker identifies the separation plane for the virtual cutter. During an autonomous mission the robot returns Home to unload a full tray and resumes the harvest. The strawberry tray holds four fruits per trip. In Telemetry, **Tray load** shows occupied slots and **Crop mass** shows the estimated weight on board. **Mission complete** appears after all mature products are deposited and the robot parks at Home. Crop mechanics and tool timing are simulation assumptions.

This distribution contains the compiled WebAssembly application and its runtime assets. Project material is licensed under Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International. See [LICENSE.txt](LICENSE.txt). Third-party materials retain their respective licenses. Dry Mud Field 001 and Rock Ground textures and the Autumn Hilly Field, Kloofendal Partly Cloudy and Kloofendal Overcast panoramas are from Poly Haven (CC0). Ground vegetation uses Grass Medium 01 and Dandelion 01 from Poly Haven (CC0).
